import type { CelloSourceLayout, WorkbookAst } from "../../core/src/internal.js";
import type { CalculationInput } from "../../core/src/evaluator/calculation.js";
import { createEditorDocument } from "./document.js";
import { hasEditorVerticalMerges } from "./table-view.js";
import { executeWithViewLocks } from "./execute-command.js";
import type { ExperimentalCommandBackend, ProjectEditorView, RenderEditorBody, EditorHistoryBackend } from "./execute-command.js";
import { formatEditorDocument } from "./layout.js";
import type { EditorDocumentCommand } from "./document-command-model.js";
import type { EditorCommandResult, EditorDocument, SheetTableViewState } from "./model.js";
import { DEFAULT_SHEET_NAME } from "./options.js";
import type { CreateEditorWorkbookOptions } from "./options.js";
import type {
  CreateEditorSessionOptions,
  EditorHistoryRecording,
  EditorSession,
  EditorSessionCommandOptions,
  EditorSessionHistoryState,
  EditorSessionMode,
  EditorSessionSnapshot,
  EditorSessionSourceOptions,
  EditorSessionSourceResult,
  SemanticEvaluation
} from "./session-model.js";
import { cloneTableViewState, getInitialSheetTableViewState, reconcileSheetTableViewState } from "./table-view-state.js";

const DEFAULT_HISTORY_LIMIT = 100;

interface History {
  past: string[];
  future: string[];
}

interface PublishOptions {
  document: EditorDocument;
  mode: EditorSessionMode | "external";
  recording?: EditorHistoryRecording;
  historyGroup?: string;
}

/** Creates the source-authoritative state shared by source, visual, and preview views. */
export function createEditorSession(options: CreateEditorSessionOptions): EditorSession {
  return new EditorSessionStore(options);
}

class EditorSessionStore implements EditorSession {
  readonly #documentOptions: CreateEditorWorkbookOptions;
  readonly #historyLimit: number;
  readonly #experimentalBackend: ExperimentalCommandBackend | undefined;
  readonly #listeners = new Set<() => void>();
  readonly #histories: Record<EditorSessionMode, History> = {
    source: { past: [], future: [] },
    visual: { past: [], future: [] }
  };

  #snapshot: EditorSessionSnapshot;
  #tableViews: Record<string, SheetTableViewState>;
  #sourceHistoryGroup: string | undefined;
  #rustHistory: EditorHistoryBackend | undefined;
  #semanticEvaluation: Promise<SemanticEvaluation> | undefined;

  constructor(options: CreateEditorSessionOptions) {
    this.#historyLimit = normalizeHistoryLimit(options.historyLimit);
    this.#experimentalBackend = options.experimentalBackend;
    this.#documentOptions = {
      ...(options.anonymousSheetName === undefined ? {} : { anonymousSheetName: options.anonymousSheetName }),
      ...(options.baseDir === undefined ? {} : { baseDir: options.baseDir }),
      ...(options.readExternalSource === undefined ? {} : { readExternalSource: options.readExternalSource }),
      ...(options.strict === undefined ? {} : { strict: options.strict }),
      sourceLayout: options.sourceLayout ?? "compact"
    };
    const document = this.#createDocument(options.source);
    this.#tableViews = createInitialTableViews(document);
    this.#snapshot = this.#makeSnapshot(document, 0, resolveActiveSheetName(document, options.activeSheetName), this.#documentOptions.sourceLayout ?? "compact");
  }

  readonly getSnapshot = (): EditorSessionSnapshot => this.#snapshot;

  readonly getSemanticWorkbook = (revision: number): WorkbookAst | undefined => {
    if (!this.isCurrentRevision(revision) || this.#documentOptions.anonymousSheetName !== undefined || this.#documentOptions.strict === true) return undefined;
    return this.#experimentalBackend?.tryWorkbook?.(this.#snapshot.source);
  };

  readonly getSemanticEvaluation = (revision: number, evaluate: (ast: WorkbookAst | CalculationInput) => Promise<SemanticEvaluation>): Promise<SemanticEvaluation> | undefined => {
    if (!this.isCurrentRevision(revision) || this.#documentOptions.anonymousSheetName !== undefined || this.#documentOptions.strict === true ||
        hasExternalSources(this.#snapshot.document)) return undefined;
    if (this.#semanticEvaluation) return this.#semanticEvaluation;
    const ast = this.#experimentalBackend?.tryCalculation?.(this.#snapshot.source) ?? this.getSemanticWorkbook(revision);
    if (!ast) return undefined;
    // Concurrent visual, preview and download consumers share the calculation,
    // not the workbook. The owned AST is released after extracting results.
    this.#semanticEvaluation = evaluate(ast);
    return this.#semanticEvaluation;
  };

  readonly projectView: ProjectEditorView = (source, sheet, rules, computed) => {
    if (source !== this.#snapshot.source || this.#documentOptions.strict === true ||
        this.#documentOptions.anonymousSheetName !== undefined ||
        hasExternalSources(this.#snapshot.document) ||
        this.#snapshot.document.diagnostics.length > 0) return undefined;
    return this.#experimentalBackend?.tryProject?.(source, sheet, rules, computed);
  };

  readonly renderBody: RenderEditorBody = (source, computed, interactive, hosted) => {
    if(source !== this.#snapshot.source || this.#documentOptions.strict === true ||
      this.#documentOptions.anonymousSheetName !== undefined ||
      hasExternalSources(this.#snapshot.document)) return undefined;
    return this.#experimentalBackend?.tryRender?.(source,computed,interactive,hosted);
  };

  // Rebuild only the UI projection after asynchronous WASM initialization.
  // Source, semantic revision and both histories remain unchanged.
  refreshBackend(): void {
    this.#activateHistory();
    if (!this.#experimentalBackend?.tryParse) return;
    const document = this.#createDocument(this.#snapshot.source);
    this.#replaceSnapshot(this.#makeSnapshot(document, this.#snapshot.revision, this.#snapshot.activeSheetName, this.#snapshot.sourceLayout));
  }

  #activateHistory(): void {
    if (this.#rustHistory) return;
    const history=this.#experimentalBackend?.createHistory?.(this.#historyLimit);
    if (!history) return;
    try {
      // Preserve source edits made while WASM was loading, including redo
      // and the current typing group. Release all reference snapshots once
      // the single canonical delta history has been seeded.
      for (const mode of ["source","visual"] as const) {
        const current=this.#histories[mode];
        const states=[...current.past,this.#snapshot.source,...current.future];
        for (let i=0;i+1<states.length;i++) {
          const group=mode==="source" && i===current.past.length-1 ? this.#sourceHistoryGroup : undefined;
          if (!history.record(states[i]!,states[i+1]!,mode,"push",group)) throw new Error("history transfer failed");
        }
        let source=states.at(-1)!;
        for (let i=0;i<current.future.length;i++) {
          const previous=history.travel(source,mode,false);
          if(previous===undefined)throw new Error("history transfer failed");
          source=previous;
        }
        if(source!==this.#snapshot.source)throw new Error("history transfer mismatch");
      }
      this.#rustHistory=history;
      this.#clearHistory("source");
      this.#clearHistory("visual");
    } catch {
      history.close();
    }
  }

  #createDocument(source: string): EditorDocument {
    return createEditorDocument(source, this.#documentOptions, this.#experimentalBackend?.tryParse, this.#experimentalBackend?.tryDescribe);
  }

  readonly getDocumentOptions = (): Readonly<CreateEditorWorkbookOptions> => ({
    ...this.#documentOptions
  });

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  setSource(source: string, options: EditorSessionSourceOptions = {}): EditorSessionSourceResult {
    if (!this.isExpectedRevision(options.expectedRevision)) {
      return {
        ok: false,
        reason: "stale-revision",
        message: staleRevisionMessage(options.expectedRevision, this.#snapshot.revision),
        snapshot: this.#snapshot
      };
    }
    if (source === this.#snapshot.source) {
      return { ok: true, snapshot: this.#snapshot };
    }
    const document = this.#createDocument(source);
    this.#publish({
      document,
      mode: "source",
      recording: options.history ?? "push",
      ...(options.historyGroup === undefined ? {} : { historyGroup: options.historyGroup })
    });
    return { ok: true, snapshot: this.#snapshot };
  }

  replaceExternalSource(source: string): EditorSessionSnapshot {
    if (source === this.#snapshot.source) {
      return this.#snapshot;
    }
    this.#publish({
      document: this.#createDocument(source),
      mode: "external"
    });
    return this.#snapshot;
  }

  execute(command: EditorDocumentCommand, options: EditorSessionCommandOptions = {}): EditorCommandResult {
    if (!this.isExpectedRevision(options.expectedRevision)) {
      return {
        ok: false,
        reason: "stale-revision",
        message: staleRevisionMessage(options.expectedRevision, this.#snapshot.revision),
        document: this.#snapshot.document
      };
    }
    const result = executeWithViewLocks(
      this.#snapshot.document,
      command,
      this.#documentOptions,
      (sheet) => Boolean(this.#tableViews[sheet.name]?.enabled) && !hasEditorVerticalMerges(sheet),
      this.#experimentalBackend
    );
    if (result.ok && result.source !== this.#snapshot.source) {
      this.#publish({ document: result.document, mode: "visual" });
    }
    return result;
  }

  format(layout: CelloSourceLayout, experimentalFormatter?: (source: string, layout: CelloSourceLayout) => string | undefined): EditorCommandResult {
    const document = this.#snapshot.document;
    let result: EditorCommandResult;
    const verified = experimentalFormatter === undefined && document.summary && !document.summary.hasExternalSources && this.#experimentalBackend?.tryFormat;
    if (verified) {
      const source = verified(document.source, layout);
      result = source === undefined
        ? { ok: false, reason: "postcondition-failed", message: "Formatting changed workbook semantics, so the source change was discarded.", document }
        : { ok: true, source, document: source === document.source ? document : this.#createDocument(source) };
    } else {
      result = formatEditorDocument(document, layout, this.#documentOptions, experimentalFormatter, this.#experimentalBackend?.tryParse);
    }
    if (!result.ok) {
      return result;
    }
    this.#documentOptions.sourceLayout = layout;
    if (result.source === this.#snapshot.source) {
      this.#replaceSnapshot(this.#makeSnapshot(this.#snapshot.document, this.#snapshot.revision, this.#snapshot.activeSheetName, layout));
      return result;
    }
    this.#publish({ document: result.document, mode: "source" });
    return result;
  }

  undo(mode: EditorSessionMode): boolean {
    if(this.#rustHistory){
      const source=this.#rustHistory.travel(this.#snapshot.source,mode,false);
      if(source===undefined)return false;
      this.#publishWithoutHistory(source);return true;
    }
    const history = this.#histories[mode];
    const source = history.past.at(-1);
    if (source === undefined) {
      return false;
    }
    history.past = history.past.slice(0, -1);
    history.future = [this.#snapshot.source, ...history.future].slice(0, this.#historyLimit);
    this.#sourceHistoryGroup = undefined;
    this.#publishWithoutHistory(source);
    return true;
  }

  redo(mode: EditorSessionMode): boolean {
    if(this.#rustHistory){
      const source=this.#rustHistory.travel(this.#snapshot.source,mode,true);
      if(source===undefined)return false;
      this.#publishWithoutHistory(source);return true;
    }
    const history = this.#histories[mode];
    const source = history.future[0];
    if (source === undefined) {
      return false;
    }
    history.future = history.future.slice(1);
    history.past = [...history.past, this.#snapshot.source].slice(-this.#historyLimit);
    this.#sourceHistoryGroup = undefined;
    this.#publishWithoutHistory(source);
    return true;
  }

  setActiveSheetName(sheetName: string): boolean {
    if (sheetName === this.#snapshot.activeSheetName || !documentSheets(this.#snapshot.document).some((sheet) => sheet.name === sheetName)) {
      return false;
    }
    this.#replaceSnapshot(this.#makeSnapshot(this.#snapshot.document, this.#snapshot.revision, sheetName, this.#snapshot.sourceLayout));
    return true;
  }

  setSourceLayout(layout: CelloSourceLayout): void {
    if (layout === this.#snapshot.sourceLayout) {
      return;
    }
    this.#documentOptions.sourceLayout = layout;
    this.#replaceSnapshot(this.#makeSnapshot(this.#snapshot.document, this.#snapshot.revision, this.#snapshot.activeSheetName, layout));
  }

  setSheetTableViewState(sheetName: string, state: SheetTableViewState): boolean {
    if (!documentSheets(this.#snapshot.document).some((sheet) => sheet.name === sheetName)) return false;
    const next = cloneTableViewState(state);
    if (tableViewStatesEqual(this.#tableViews[sheetName], next)) return false;
    this.#tableViews = { ...this.#tableViews, [sheetName]: next };
    this.#replaceSnapshot(this.#makeSnapshot(this.#snapshot.document, this.#snapshot.revision, this.#snapshot.activeSheetName, this.#snapshot.sourceLayout));
    return true;
  }

  isCurrentRevision(revision: number): boolean {
    return revision === this.#snapshot.revision;
  }

  #publish(options: PublishOptions): void {
    const previousSource = this.#snapshot.source;
    if (options.mode === "external") {
      this.#rustHistory?.clear();
      this.#clearHistory("source");
      this.#clearHistory("visual");
      this.#tableViews = createInitialTableViews(options.document);
    } else {
      this.#tableViews = reconcileTableViews(options.document, this.#tableViews);
      if(this.#rustHistory){
        if(!this.#rustHistory.record(previousSource,options.document.source,options.mode,options.recording,options.historyGroup)){
          throw new Error("Rust history rejected a published edit");
        }
      } else {
        const history = this.#histories[options.mode];
        const merge =
          options.mode === "source" &&
          options.recording === "merge" &&
          options.historyGroup !== undefined &&
          options.historyGroup === this.#sourceHistoryGroup &&
          history.past.length > 0;
        if (!merge) {
          history.past = [...history.past, previousSource].slice(-this.#historyLimit);
        }
        history.future = [];
        this.#clearHistory(options.mode === "source" ? "visual" : "source");
        this.#sourceHistoryGroup = options.mode === "source" ? options.historyGroup : undefined;
      }
    }
    const activeSheetName = resolveActiveSheetName(options.document, this.#snapshot.activeSheetName);
    this.#replaceSnapshot(this.#makeSnapshot(options.document, this.#snapshot.revision + 1, activeSheetName, this.#documentOptions.sourceLayout ?? "compact"));
  }

  #publishWithoutHistory(source: string): void {
    const document = this.#createDocument(source);
    this.#tableViews = reconcileTableViews(document, this.#tableViews);
    this.#replaceSnapshot(this.#makeSnapshot(document, this.#snapshot.revision + 1, resolveActiveSheetName(document, this.#snapshot.activeSheetName), this.#snapshot.sourceLayout));
  }

  #clearHistory(mode: EditorSessionMode): void {
    this.#histories[mode] = { past: [], future: [] };
    if (mode === "source") {
      this.#sourceHistoryGroup = undefined;
    }
  }

  #makeSnapshot(document: EditorDocument, revision: number, activeSheetName: string, sourceLayout: CelloSourceLayout): EditorSessionSnapshot {
    return {
      revision,
      source: document.source,
      document,
      sourceLayout,
      activeSheetName,
      tableViews: cloneTableViews(this.#tableViews),
      histories: {
        source: this.#historyState("source"),
        visual: this.#historyState("visual")
      }
    };
  }

  #historyState(mode: EditorSessionMode): EditorSessionHistoryState {
    const depths=this.#rustHistory?.depth(mode);
    if(!depths)return historyState(this.#histories[mode]);
    return {...depths,canUndo:depths.undoDepth>0,canRedo:depths.redoDepth>0};
  }

  #replaceSnapshot(snapshot: EditorSessionSnapshot): void {
    if (snapshot.document !== this.#snapshot.document) this.#semanticEvaluation = undefined;
    this.#snapshot = snapshot;
    for (const listener of this.#listeners) {
      listener();
    }
  }

  private isExpectedRevision(expectedRevision: number | undefined): boolean {
    return expectedRevision === undefined || expectedRevision === this.#snapshot.revision;
  }
}

function documentSheets(document: EditorDocument) {
  return document.summary?.sheets ?? document.workbook.sheets;
}
function hasExternalSources(document: EditorDocument): boolean {
  return document.summary?.hasExternalSources ?? document.sourceMap.sheets.some(sheet => sheet.externalSources.length > 0);
}

function createInitialTableViews(document: EditorDocument): Record<string, SheetTableViewState> {
  return Object.fromEntries(documentSheets(document).map((sheet) => [sheet.name, getInitialSheetTableViewState(sheet.views)]));
}

function reconcileTableViews(document: EditorDocument, current: Record<string, SheetTableViewState>): Record<string, SheetTableViewState> {
  return Object.fromEntries(
    documentSheets(document).map((sheet) => {
      const previous = Object.hasOwn(current, sheet.name) ? current[sheet.name] : undefined;
      return [sheet.name, reconcileSheetTableViewState(sheet.views, previous)];
    })
  );
}

function cloneTableViews(states: Record<string, SheetTableViewState>): Record<string, SheetTableViewState> {
  return Object.fromEntries(Object.entries(states).map(([name, state]) => [name, cloneTableViewState(state)]));
}

function tableViewStatesEqual(left: SheetTableViewState | undefined, right: SheetTableViewState): boolean {
  return Boolean(
    left &&
    left.enabled === right.enabled &&
    left.selectedSavedView === right.selectedSavedView &&
    left.columns.length === right.columns.length &&
    left.columns.every((rule, index) => rule.filter === right.columns[index]?.filter && rule.sort === right.columns[index]?.sort)
  );
}

function historyState(history: History): EditorSessionHistoryState {
  return {
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    undoDepth: history.past.length,
    redoDepth: history.future.length
  };
}

function resolveActiveSheetName(document: EditorDocument, requested: string | undefined): string {
  const requestedSheet = documentSheets(document).find((sheet) => sheet.name === requested);
  return requestedSheet?.name ?? documentSheets(document)[0]?.name ?? DEFAULT_SHEET_NAME;
}

function normalizeHistoryLimit(limit: number | undefined): number {
  return limit !== undefined && Number.isSafeInteger(limit) && limit > 0 ? limit : DEFAULT_HISTORY_LIMIT;
}

function staleRevisionMessage(expected: number | undefined, actual: number): string {
  return `The command expected source revision ${expected ?? "unknown"}, but the current revision is ${actual}.`;
}
