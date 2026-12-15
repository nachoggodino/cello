import type { CellNode, RowNode, SheetNode, WorkbookAst, ParsedCelloDocument } from "../shared/types.js";

// A private ABI, not a document model. The same Rust AST supplies each field.
// Tuple encoding avoids repeating property names across thousands of cells.
type WireCell = [row: number, col: number, raw: string, kind: CellNode["kind"], inferredType: CellNode["inferredType"], value: CellNode["value"], modifiers: CellNode["modifiers"], colspan: number, rowspan: number, formula?: string, formulaHeaders?: string[]];
type WireRow = Omit<RowNode, "cells"> & {cells: WireCell[]};
type WireSheet = Omit<SheetNode, "rows"> & {rows: WireRow[]};
type WireWorkbook = Omit<WorkbookAst, "sheets"> & {sheets: WireSheet[]};
type WireDocument = Omit<ParsedCelloDocument, "workbook"> & {workbook: WireWorkbook};

function decodeCell(cell: WireCell): CellNode {
  const [row,col,raw,kind,inferredType,value,modifiers,colspan,rowspan,formula,formulaHeaders]=cell;
  const decoded: CellNode = {row,col,raw,kind,inferredType,value,modifiers,colspan,rowspan};
  if (formula !== undefined) decoded.formula = formula;
  if (formulaHeaders !== undefined) decoded.formulaHeaders = formulaHeaders;
  return decoded;
}

export function decodeWorkbook(input: unknown): WorkbookAst {
  const book = input as WireWorkbook;
  // Mutate only freshly decoded transport arrays to avoid retaining two ASTs.
  for (const sheet of book.sheets) {
    for (const row of sheet.rows) {
      const cells = row.cells;
      const decoded = cells as unknown as CellNode[];
      for (const [index,cell] of cells.entries()) decoded[index] = decodeCell(cell);
    }
  }
  return book as unknown as WorkbookAst;
}

export function decodeDocument(input: unknown): ParsedCelloDocument {
  const document = input as WireDocument;
  decodeWorkbook(document.workbook);
  return document as unknown as ParsedCelloDocument;
}
