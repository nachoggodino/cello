import { canonicalizeViewColumns } from "../../core/src/internal.js";
import type { AliasDeclaration, Modifier, SheetFormat, SheetLayout, SheetView } from "../../core/src/internal.js";
import { isJsonNumber } from "./source.js";
import type { EditorCell, EditorRow, EditorSheet, EditorWorkbook } from "./model.js";

export function sheetsEqual(left: EditorSheet[], right: EditorSheet[]): boolean {
  return left.length === right.length && left.every((sheet, index) => sheetEqual(sheet, right[index]));
}

export function persistedWorkbooksEqual(left: EditorWorkbook, right: EditorWorkbook): boolean {
  return (
    aliasesEqual(left.aliases ?? [], right.aliases ?? []) &&
    left.sheets.length === right.sheets.length &&
    left.sheets.every((sheet, index) => sheetEqual(sheet, right.sheets[index], true))
  );
}

function trimTrailingBlankCells(cells: EditorCell[]): EditorCell[] {
  let end = cells.length;
  while (end > 0) {
    const cell = cells[end - 1];
    if (!cell || cell.raw.trim().length > 0 || cell.modifiers.length > 0) {
      break;
    }
    end -= 1;
  }
  return cells.slice(0, end);
}

// Patch planning compares exact text. Only account for parser normalization
// when checking the persisted document against the requested edit.
export function sheetEqual(left: EditorSheet | undefined, right: EditorSheet | undefined, persisted = false): boolean {
  return Boolean(
    left &&
    right &&
    left.name === right.name &&
    sheetFormatsEqual(left.format, right.format) &&
    sheetLayoutsEqual(left.layout, right.layout) &&
    viewsEqual(left.views, right.views) &&
    rowsEqual(left.rows, right.rows, persisted ? left.format.kind : undefined) &&
    defaultsEqual(left.defaults, right.defaults, persisted)
  );
}

function defaultsEqual(left: EditorCell[], right: EditorCell[], persisted: boolean): boolean {
  return persisted ? cellsEqual(trimTrailingBlankCells(left), trimTrailingBlankCells(right), "cello") : cellsEqual(left, right);
}

export function viewsEqual(left: readonly SheetView[], right: readonly SheetView[]): boolean {
  return (
    left.length === right.length &&
    left.every((view, index) => {
      const candidate = right[index];
      const columns = canonicalizeViewColumns(view.columns);
      const candidateColumns = canonicalizeViewColumns(candidate?.columns ?? []);
      return Boolean(
        candidate &&
        view.name === candidate.name &&
        view.default === candidate.default &&
        columns.length === candidateColumns.length &&
        columns.every((rule, colIndex) => rule.filter === candidateColumns[colIndex]?.filter && rule.sort === candidateColumns[colIndex]?.sort)
      );
    })
  );
}

export function rowsEqual(left: EditorRow[], right: EditorRow[], format?: SheetFormat["kind"]): boolean {
  return left.length === right.length && left.every((row, index) => rowEqual(row, right[index], format));
}

export function rowEqual(left: EditorRow | undefined, right: EditorRow | undefined, format?: SheetFormat["kind"]): boolean {
  return Boolean(left && right && (left === right || (left.kind === right.kind && modifiersEqual(left.modifiers, right.modifiers) && cellsEqual(left.cells, right.cells, format))));
}

export function cellsEqual(left: EditorCell[], right: EditorCell[], format?: SheetFormat["kind"]): boolean {
  return left.length === right.length && left.every((cell, index) => cellEqual(cell, right[index], format));
}

export function cellEqual(left: EditorCell | undefined, right: EditorCell | undefined, format?: SheetFormat["kind"]): boolean {
  if (!left || !right || !modifiersEqual(left.modifiers, right.modifiers)) return false;
  if (left.raw === right.raw) return true;
  if (format === "cello") return left.raw.trim() === right.raw.trim();
  return format === "json" && Number.isFinite(left.literalValue) && isJsonNumber(right.raw) && left.literalValue === Number(right.raw);
}

export function modifiersEqual(left: Modifier[], right: Modifier[]): boolean {
  return (
    left.length === right.length &&
    left.every((modifier, index) => {
      const candidate = right[index];
      return Boolean(candidate && modifier.raw === candidate.raw && modifier.key === candidate.key && modifier.value === candidate.value);
    })
  );
}

export function aliasesEqual(left: AliasDeclaration[], right: AliasDeclaration[]): boolean {
  return (
    left.length === right.length &&
    left.every((alias, index) => {
      const candidate = right[index];
      return Boolean(candidate && alias.namespace === candidate.namespace && alias.name === candidate.name && modifiersEqual(alias.modifiers, candidate.modifiers));
    })
  );
}

export function sheetLayoutsEqual(left: SheetLayout | undefined, right: SheetLayout | undefined): boolean {
  return left?.columns === right?.columns && left?.rows === right?.rows;
}

export function sheetFormatsEqual(left: SheetFormat, right: SheetFormat): boolean {
  if (left.kind !== right.kind) {
    return false;
  }
  if (left.kind === "delimited" && right.kind === "delimited") {
    return left.delimiter === right.delimiter && left.noHeader === right.noHeader && left.alias === right.alias;
  }
  if (left.kind === "json" && right.kind === "json") {
    return left.path === right.path;
  }
  return true;
}
