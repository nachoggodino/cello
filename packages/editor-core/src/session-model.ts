import type { CelloSourceLayout } from "../../core/src/formatter/source-layout.js";
import type { WorkbookAst, Diagnostic } from "../../core/src/shared/types.js";
import type { CalculationInput } from "../../core/src/evaluator/calculation.js";
import type { EditorDocumentCommand } from "./document-command-model.js";
import type { ExperimentalCommandBackend, ProjectEditorView, RenderEditorBody } from "./execute-command.js";
import type { ComputedCellValues, EditorCommandResult, EditorDocument } from "./model.js";
import type { SheetTableViewState } from "./model.js";
import type { CreateEditorWorkbookOptions } from "./options.js";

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
  /** Internal opt-in migration seam; never used by the default engine. */
  experimentalBackend?: ExperimentalCommandBackend;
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
  /** Internal migration boundary for semantic consumers; returns a transient AST. */
  getSemanticWorkbook?: (revision: number) => WorkbookAst | undefined;
  getSemanticEvaluation?: (revision: number, evaluate: (ast: WorkbookAst | CalculationInput) => Promise<SemanticEvaluation>) => Promise<SemanticEvaluation> | undefined;
  projectView?: ProjectEditorView;
  filterValid?: (source:string) => boolean;
  renderBody?: RenderEditorBody;
  refreshBackend?: () => void;
  subscribe: (listener: () => void) => () => void;
  setSource: (source: string, options?: EditorSessionSourceOptions) => EditorSessionSourceResult;
  replaceExternalSource: (source: string) => EditorSessionSnapshot;
  execute: (command: EditorDocumentCommand, options?: EditorSessionCommandOptions) => EditorCommandResult;
  format: (layout: CelloSourceLayout, experimentalFormatter?: (source: string, layout: CelloSourceLayout) => string | undefined) => EditorCommandResult;
  undo: (mode: EditorSessionMode) => boolean;
  redo: (mode: EditorSessionMode) => boolean;
  setActiveSheetName: (sheetName: string) => boolean;
  setSourceLayout: (layout: CelloSourceLayout) => void;
  setSheetTableViewState: (sheetName: string, state: SheetTableViewState) => boolean;
  isCurrentRevision: (revision: number) => boolean;
}
