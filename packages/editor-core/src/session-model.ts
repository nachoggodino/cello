import type { CelloSourceLayout } from "../../core/src/formatter/source-layout.js";
import type { Diagnostic } from "../../core/src/shared/types.js";
import type { CalculationInput } from "../../core/src/evaluator/calculation.js";
import type { EditorDocumentCommand } from "./document-command-model.js";
import type { ViewColumnRule } from "../../core/src/shared/types.js";
import type { TableViewProjection } from "../../core/src/shared/table-view-engine.js";
import type { ComputedCellValues, EditorCommandResult, EditorDocument } from "./model.js";
import type { SheetTableViewState } from "./model.js";
import type { CreateEditorWorkbookOptions } from "./options.js";

export type ProjectEditorView = (source: string, sheet: number, rules: readonly ViewColumnRule[], computed: ComputedCellValues) => TableViewProjection | undefined;
export type RenderEditorBody = (source: string, computed: ComputedCellValues, interactive: boolean, hosted: boolean) => string | undefined;

export type EditorSessionMode = "source" | "visual";
export type EditorHistoryRecording = "push" | "merge";

export interface EditorSessionHistoryState {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoDepth: number;
  readonly redoDepth: number;
}

export interface EditorSessionSnapshot {
  readonly revision: number;
  readonly source: string;
  readonly document: EditorDocument;
  readonly sourceLayout: CelloSourceLayout;
  readonly activeSheetName: string;
  readonly tableViews: Readonly<Record<string, SheetTableViewState>>;
  readonly histories: Readonly<Record<EditorSessionMode, EditorSessionHistoryState>>;
}

export interface CreateEditorSessionOptions extends CreateEditorWorkbookOptions {
  source: string;
  activeSheetName?: string;
  historyLimit?: number;
}

export interface EditorSessionSourceOptions {
  expectedRevision?: number;
  history?: EditorHistoryRecording;
  historyGroup?: string;
}

export interface EditorSessionCommandOptions {
  expectedRevision?: number;
}

export type EditorSessionSourceResult =
  | { ok: true; snapshot: EditorSessionSnapshot }
  | {
      ok: false;
      reason: "stale-revision";
      message: string;
      snapshot: EditorSessionSnapshot;
    };

/** Revision-scoped calculation output; never retains the transferred AST. */
export interface SemanticEvaluation {
  values: ComputedCellValues;
  diagnostics: readonly Diagnostic[];
  ambiguous: boolean;
}

export interface EditorSession {
  getSnapshot: () => EditorSessionSnapshot;
  getDocumentOptions: () => Readonly<CreateEditorWorkbookOptions>;
  /** Revision-scoped calculation projection from the native engine. */
  getSemanticEvaluation?: (revision: number, evaluate: (input: CalculationInput) => Promise<SemanticEvaluation>) => Promise<SemanticEvaluation> | undefined;
  projectView?: ProjectEditorView;
  filterValid?: (source:string) => boolean;
  renderBody?: RenderEditorBody;
  subscribe: (listener: () => void) => () => void;
  setSource: (source: string, options?: EditorSessionSourceOptions) => EditorSessionSourceResult;
  replaceExternalSource: (source: string) => EditorSessionSnapshot;
  execute: (command: EditorDocumentCommand, options?: EditorSessionCommandOptions) => EditorCommandResult;
  format: (layout: CelloSourceLayout) => EditorCommandResult;
  undo: (mode: EditorSessionMode) => boolean;
  redo: (mode: EditorSessionMode) => boolean;
  setActiveSheetName: (sheetName: string) => boolean;
  setSourceLayout: (layout: CelloSourceLayout) => void;
  setSheetTableViewState: (sheetName: string, state: SheetTableViewState) => boolean;
  isCurrentRevision: (revision: number) => boolean;
}
