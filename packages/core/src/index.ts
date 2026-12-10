export { parse, parseDocument } from "./parser/parse.js";
export { evaluate } from "./evaluator/evaluate.js";
export { formatSource } from "./formatter/source-layout.js";
export type { CelloSourceLayout, FormatSourceOptions } from "./formatter/source-layout.js";
import type { render as renderWorkbook } from "./renderer/render.js";

// Rendering is already async; parse-only consumers need not load HTML templates or styles.
export const render: typeof renderWorkbook = async (...args) => (await import("./renderer/render.js")).render(...args);
export { validate } from "./validator/validate.js";
export { DIAGNOSTIC_CODES } from "./shared/types.js";

export type {
  CellKind,
  CellNode,
  CelloCellSourceLocation,
  CelloRowSourceLocation,
  CelloSheetSourceLocation,
  CelloSourceMap,
  CelloSourceSpan,
  ColumnNode,
  Diagnostic,
  DiagnosticCategory,
  DiagnosticCode,
  DiagnosticContextValue,
  DiagnosticLevel,
  DiagnosticLocation,
  DiagnosticStage,
  EvaluateOptions,
  ExternalDependency,
  ExternalSourceLimits,
  InferredType,
  AliasDeclaration,
  AliasNamespace,
  Modifier,
  ParseOptions,
  ParsedCelloDocument,
  RenderOptions,
  RowKind,
  RowNode,
  SheetColumnsDefault,
  SheetFormat,
  SheetLayout,
  SheetNode,
  SheetRowsDefault,
  SheetView,
  ViewColumnRule,
  ViewSortDirection,
  WorkbookAst
} from "./shared/types.js";
export type { ValidateOptions, ValidateResult } from "./validator/validate.js";
