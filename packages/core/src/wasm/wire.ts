import type { CellNode, RowNode, SheetNode, WorkbookAst, ParsedCelloDocument } from "../shared/types.js";

// Private ABI encoding of canonical native fields. This is not a parser.
// Each row carries consecutive groups of five fields: raw, kind ID,
// type ID, value (null means identical raw string for text/date), details.
const kinds = ["value", "formula", "merge-left", "merge-up", "empty"] as const;
const types = ["number", "date", "boolean", "text", "empty"] as const;
type Details = [modifiers: CellNode["modifiers"], colspan: number, rowspan: number, formula?: string, formulaHeaders?: string[]];
type WireRow = Omit<RowNode, "cells"> & { cells: unknown[] };
type WireSheet = Omit<SheetNode, "rows"> & { rows: WireRow[] };
type WireWorkbook = Omit<WorkbookAst, "sheets"> & { sheets: WireSheet[] };
type WireDocument = Omit<ParsedCelloDocument, "workbook"> & { workbook: WireWorkbook };

function decodeCell(fields: unknown[], i: number, row: number): CellNode {
  const raw = fields[i] as string;
  const kind = kinds[fields[i + 1] as number];
  const inferredType = types[fields[i + 2] as number];
  if (!kind || !inferredType) throw new Error("Invalid native cell type");
  const encoded = fields[i + 3] as CellNode["value"];
  const value = encoded === null && (inferredType === "text" || inferredType === "date") ? raw : encoded;
  const cell: CellNode = { row, col: i / 5 + 1, raw, kind, inferredType, value, modifiers: [], colspan: 1, rowspan: 1 };
  const details = fields[i + 4] as Details | null;
  if (details) applyDetails(cell, details);
  return cell;
}

function applyDetails(cell: CellNode, details: Details): void {
  cell.modifiers = details[0];
  cell.colspan = details[1];
  cell.rowspan = details[2];
  if (details[3] !== undefined) cell.formula = details[3];
  if (details[4] !== undefined) cell.formulaHeaders = details[4];
}

function decodeRow(row: WireRow): RowNode {
  const fields = row.cells;
  const cells: CellNode[] = [];
  if (fields.length % 5 !== 0) throw new Error("Invalid native row encoding");
  for (let i = 0; i < fields.length; i += 5) cells.push(decodeCell(fields, i, row.index));
  return { ...row, cells };
}

export function decodeWorkbook(input: unknown): WorkbookAst {
  const book = input as WireWorkbook;
  return { ...book, sheets: book.sheets.map((sheet) => ({ ...sheet, rows: sheet.rows.map(decodeRow) })) };
}

export function decodeDocument(input: unknown): ParsedCelloDocument {
  const document = input as WireDocument;
  return { ...document, workbook: decodeWorkbook(document.workbook) };
}
