import type { CellNode, ColumnNode, Diagnostic, RowNode } from "../shared/types.js";

/** Transport projection of the retained Rust workbook, not a document AST. */
export type CalculationCell = Pick<CellNode, "row" | "col" | "kind" | "inferredType" | "value" | "formula" | "formulaHeaders" | "computed">;
export type CalculationRow = Pick<RowNode, "index" | "kind" | "sourceLine"> & { cells: CalculationCell[] };
export interface CalculationSheet {
  name: string;
  rows: CalculationRow[];
  columns: Array<Pick<ColumnNode, "index" | "name">>;
}
export interface CalculationWorkbook {
  sheets: CalculationSheet[];
  diagnostics: Diagnostic[];
}
/** Rust has already checked identity. Empty sheets means no evaluator work. */
export interface CalculationInput extends CalculationWorkbook {
  ambiguous: boolean;
  delta?: CalculationDelta;
  /** Canonical Rust formula translations, keyed by zero-based sheet and one-based cell. */
  translated?: Record<string, string>;
}

/** Verified literal-cell changes, with coordinates in the same 1-based calculation contract. */
export interface CalculationDelta {
  base: number;
  revision: number;
  cells: Array<{ sheet: number; cell: CalculationCell }>;
}
