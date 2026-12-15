import type { CelloSourceLayout } from "../../core/src/formatter/source-layout.js";
import type { CalculationInput } from "../../core/src/evaluator/calculation.js";
import { hasEditorVerticalMerges } from "./table-view.js";
import type { ProjectEditorView, RenderEditorBody } from "./execute-command.js";
import type { RustCommandBackend } from "./rust-backend.js";
import { createNativeDocument } from "./document-projection.js";
import { executeNativeCommand } from "./native-command.js";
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

interface PublishOptions {
  document: EditorDocument;
  mode: EditorSessionMode | "external";
  recording?: EditorHistoryRecording;
  historyGroup?: string;
}

/** Host revision and view state; source semantics and history belong to Rust. */
export class EditorSessionStore implements EditorSession {
  readonly #documentOptions: CreateEditorWorkbookOptions;
  readonly #listeners = new Set<() => void>();

  #snapshot: EditorSessionSnapshot;
  #tableViews: Record<string, SheetTableViewState>;
  readonly #rustHistory: NonNullable<ReturnType<RustCommandBackend["createHistory"]>>;
  #semanticEvaluation: Promise<SemanticEvaluation> | undefined;

  constructor(options: CreateEditorSessionOptions, private readonly backend: RustCommandBackend & { onAccepted?(): void }) {
    this.#documentOptions = {
      ...(options.anonymousSheetName === undefined ? {} : { anonymousSheetName: options.anonymousSheetName }),
      ...(options.baseDir === undefined ? {} : { baseDir: options.baseDir }),
      ...(options.readExternalSource === undefined ? {} : { readExternalSource: options.readExternalSource }),
      ...(options.strict === undefined ? {} : { strict: options.strict }),
      sourceLayout: options.sourceLayout ?? "compact"
    };
    const document = this.#createDocument(options.source);
    this.#tableViews = createInitialTableViews(document);
    const history = backend.createHistory(normalizeHistoryLimit(options.historyLimit));
    if (!history) throw new Error("Native history unavailable.");
    this.#rustHistory = history;
    this.#snapshot = this.#makeSnapshot(document, 0, resolveActiveSheetName(document, options.activeSheetName), this.#documentOptions.sourceLayout ?? "compact");
  }

  readonly getSnapshot = (): EditorSessionSnapshot => this.#snapshot;

  readonly getSemanticEvaluation = (revision: number, evaluate: (input: CalculationInput) => Promise<SemanticEvaluation>): Promise<SemanticEvaluation> | undefined => {
    if (!this.isCurrentRevision(revision)) return undefined;
    if (this.#semanticEvaluation) return this.#semanticEvaluation;
    const ast = this.backend.tryCalculation(this.#snapshot.source);
    if (!ast) return undefined;
    // Concurrent visual, preview and download consumers share the calculation,
    // not the workbook. The owned AST is released after extracting results.
    this.#semanticEvaluation = evaluate(ast);
    return this.#semanticEvaluation;
  };

  readonly filterValid = (source:string):boolean => this.backend.filterValid(source);

  readonly projectView: ProjectEditorView = (source, sheet, rules, computed) => {
    if (source !== this.#snapshot.source) return undefined;
    return this.backend.tryProject(source, sheet, rules, computed);
  };

  readonly renderBody: RenderEditorBody = (source, computed, interactive, hosted) => {
    if(source !== this.#snapshot.source) return undefined;
    return this.backend.tryRender(source,computed,interactive,hosted);
  };

  #createDocument(source: string, retainInputs?: boolean): EditorDocument {
    return createNativeDocument(source, this.#documentOptions, this.backend.tryDescribe, undefined, retainInputs);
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
    const result = executeNativeCommand(
      this.#snapshot.document,
      command,
      this.#documentOptions,
      (sheet) => Boolean(this.#tableViews[sheet.name]?.enabled) && !hasEditorVerticalMerges(sheet),
      this.backend
    );
    if (result.ok && result.source !== this.#snapshot.source) {
      this.#publish({ document: result.document, mode: "visual" });
    }
    return result;
  }

  format(layout: CelloSourceLayout): EditorCommandResult {
    const document = this.#snapshot.document;
    const source = this.backend.tryFormat(document.source, layout);
    if (source === undefined) return { ok: false, reason: "postcondition-failed", message: "Formatting changed workbook semantics, so the source change was discarded.", document };
    const result: EditorCommandResult = { ok: true, source, document: source === document.source ? document : this.#createDocument(source, true) };
    this.#documentOptions.sourceLayout = layout;
    if (result.source === this.#snapshot.source) {
      this.#replaceSnapshot(this.#makeSnapshot(this.#snapshot.document, this.#snapshot.revision, this.#snapshot.activeSheetName, layout));
      return result;
    }
    this.#publish({ document: result.document, mode: "source" });
    return result;
  }

  undo(mode: EditorSessionMode): boolean { return this.#travel(mode, false); }
  redo(mode: EditorSessionMode): boolean { return this.#travel(mode, true); }

  #travel(mode: EditorSessionMode, forward: boolean): boolean {
    const source = this.#rustHistory.travel(this.#snapshot.source, mode, forward);
    if (source === undefined) return false;
    const document = this.#createDocument(source, mode === "visual");
    this.#tableViews = reconcileTableViews(document, this.#tableViews);
    this.#replaceSnapshot(this.#makeSnapshot(document, this.#snapshot.revision + 1, resolveActiveSheetName(document, this.#snapshot.activeSheetName), this.#snapshot.sourceLayout));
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
      this.#rustHistory.clear();
      this.#tableViews = createInitialTableViews(options.document);
    } else {
      this.#tableViews = reconcileTableViews(options.document, this.#tableViews);
      if (!this.#rustHistory.record(previousSource, options.document.source, options.mode, options.recording, options.historyGroup)) {
        throw new Error("Rust history rejected a published edit");
      }
    }
    const activeSheetName = resolveActiveSheetName(options.document, this.#snapshot.activeSheetName);
    this.#replaceSnapshot(this.#makeSnapshot(options.document, this.#snapshot.revision + 1, activeSheetName, this.#documentOptions.sourceLayout ?? "compact"));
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
    const depths=this.#rustHistory.depth(mode);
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
