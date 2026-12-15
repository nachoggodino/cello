import { CELLO_TONE_NAMES } from "../../core/src/shared/display.js";
import type { DocumentSummary } from "../../core/src/shared/types.js";
import type {
  AliasDeclaration,
  CelloCellSourceLocation,
  CelloRowSourceLocation,
  CelloSheetSourceLocation,
  CelloSourceMap,
  CelloSourceSpan,
  Diagnostic,
  Modifier,
  SheetFormat,
  SheetLayout,
  SheetView,
  ViewColumnRule
} from "../../core/src/shared/types.js";

export interface EditorCell {
  /** Typed value from a foreign table. Its raw text never carries Cello syntax. */
  literalValue?: string | number | boolean | null;
  raw: string;
  modifiers: Modifier[];
  /** Canonical native merge geometry, omitted for ordinary cells. */
  span?: { hidden: boolean; colspan: number; rowspan: number };
}

export interface EditorRow {
  kind: "header" | "data";
  modifiers: Modifier[];
  cells: EditorCell[];
}

export interface EditorSheet {
  name: string;
  format: SheetFormat;
  layout?: SheetLayout;
  externalSource?: EditorExternalSource;
  rows: EditorRow[];
  defaults: EditorCell[];
  views: SheetView[];
  /** Native sheet metadata; absent only on empty presentation placeholders. */
  hasMerges?: boolean;
  hasVerticalMerges?: boolean;
}

export interface SheetTableViewState {
  enabled: boolean;
  columns: ViewColumnRule[];
  selectedSavedView?: string;
}

export interface EditorWorkbook {
  aliases?: AliasDeclaration[];
  sheets: EditorSheet[];
}

export interface EditorExternalSource {
  path: string;
  status: "unresolved" | "loaded" | "unsupported" | "error";
  message?: string;
}

export type EditorSourceSpan = CelloSourceSpan;
export type EditorCellSourceLocation = CelloCellSourceLocation;
export type EditorRowSourceLocation = CelloRowSourceLocation;
export type EditorSheetSourceLocation = CelloSheetSourceLocation;
export type EditorSourceMap = CelloSourceMap;

export type EditorDiagnostic = Diagnostic & {
  code?: string;
};

export interface EditorDocument {
  source: string;
  /** Retained metadata; full projection is materialized only for legacy consumers. */
  summary?: DocumentSummary;
  cachedProjection?: () => EditorWorkbook | undefined;
  workbook: EditorWorkbook;
  sourceMap: EditorSourceMap;
  diagnostics: EditorDiagnostic[];
}

export interface EditorCommandFailure {
  ok: false;
  reason:
    | "unsupported-source-region"
    | "stale-source-map"
    | "ambiguous-cell-location"
    | "invalid-command"
    | "stale-revision"
    | "external-source-unavailable"
    | "source-provenance-required"
    | "postcondition-failed";
  message: string;
  document: EditorDocument;
}

export interface EditorCommandSuccess {
  ok: true;
  source: string;
  document: EditorDocument;
}

export type EditorCommandResult = EditorCommandSuccess | EditorCommandFailure;

export interface CellAddress {
  sheetIndex: number;
  rowIndex: number;
  colIndex: number;
}

export type ModifierScope = "cell" | "row" | "column";
export type ToggleModifierKey = "bold" | "italic" | "strike";
export type ColorModifierKey = "bg" | "color";
export type SheetColumnsMode = "normal" | "fit";
export type SheetRowsMode = "ellipsis" | "wrap";
export type MergeDirection = "left" | "up";
export type ComputedCellValue = string | number | boolean | null;
export type ComputedCellValues = Record<string, ComputedCellValue>;
export const TEXT_TONES = CELLO_TONE_NAMES;
export type TextTone = (typeof TEXT_TONES)[number];

export interface EditorCellStyle {
  background?: string;
  color?: string;
  fontSize?: string;
  fontStyle?: string;
  fontWeight?: number;
  height?: string;
  maxHeight?: string;
  maxWidth?: string;
  minHeight?: string;
  minWidth?: string;
  overflow?: string;
  overflowWrap?: "anywhere";
  textOverflow?: string;
  textDecoration?: string;
  whiteSpace?: "normal" | "nowrap";
  width?: string;
  WebkitBoxOrient?: "vertical";
  WebkitLineClamp?: number;
}
