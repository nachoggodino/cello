import { getCellAt, getCellSourceText, getCellRangeSize, getVisualCellSpan } from "../../editor-core/src/internal.js";
import type { CellAddress, EditorCommandTarget, EditorDocumentCommand, EditorSheet, EditorWorkbook, ViewColumnRule } from "../../editor-core/src/internal.js";
import { createCellSelection, isPasteCompatibleWithMergedCells } from "./selection.js";
import type { GridSelection, getSelectionRange } from "./selection.js";
import { getGridCellId } from "./interactions/grid.js";
import type { ModifierScope } from "./derivedSelection.js";

export function withoutViewRuleKey(rule: ViewColumnRule, key: keyof ViewColumnRule): ViewColumnRule {
  const next = { ...rule };
  Reflect.deleteProperty(next, key);
  return next;
}

export function updateColumnViewRules(current: readonly ViewColumnRule[], colIndex: number, rule: ViewColumnRule): ViewColumnRule[] {
  const columns = current.map((candidate) => (rule.sort ? withoutViewRuleKey(candidate, "sort") : { ...candidate }));
  while (columns.length <= colIndex) columns.push({});
  columns[colIndex] = rule;
  return columns;
}

export function getSelectedViewRowIndices(selection: GridSelection, displayedRowIndices: readonly number[]): number[] {
  if (selection.kind === "columns") return [...displayedRowIndices];
  const anchor = displayedRowIndices.indexOf(selection.anchor.rowIndex);
  const active = displayedRowIndices.indexOf(selection.active.rowIndex);
  if (anchor < 0 || active < 0) return [];
  return displayedRowIndices.slice(Math.min(anchor, active), Math.max(anchor, active) + 1);
}

export function reconcileSelectionWithDisplayedRows(selection: GridSelection, displayedRowIndices: readonly number[], sheet: EditorSheet): GridSelection {
  if (selection.kind === "default" || displayedRowIndices.length === 0) return selection;
  if (displayedRowIndices.includes(selection.anchor.rowIndex) && displayedRowIndices.includes(selection.active.rowIndex)) {
    return selection;
  }
  const rowIndex = displayedRowIndices.find((index) => sheet.rows[index]?.kind === "data") ?? displayedRowIndices[0] ?? 0;
  return createCellSelection({ ...selection.active, rowIndex });
}

export function getViewRangeAddresses(range: ReturnType<typeof getSelectionRange>, rowIndices: readonly number[]): CellAddress[] {
  return rowIndices.flatMap((rowIndex) =>
    Array.from({ length: range.endCol - range.startCol + 1 }, (_, offset) => ({ sheetIndex: range.sheetIndex, rowIndex, colIndex: range.startCol + offset }))
  );
}

export function copyViewRangeAsTsv(workbook: EditorWorkbook, range: ReturnType<typeof getSelectionRange>, rowIndices: readonly number[]): string {
  const sheet = workbook.sheets[range.sheetIndex];
  return rowIndices
    .map((rowIndex) =>
      Array.from({ length: range.endCol - range.startCol + 1 }, (_, offset) =>
        getCellSourceText(getCellAt(sheet, rowIndex, range.startCol + offset))
          .replace(/\r\n/g, "\n")
          .replace(/\r/g, "\n")
          .replace(/\t/g, " ")
      ).join("\t")
    )
    .join("\n");
}

export function createVisibleClearCommand(
  sheet: EditorSheet,
  range: ReturnType<typeof getSelectionRange>,
  selectedRows: readonly number[],
  includeModifiers: boolean
): EditorDocumentCommand | undefined {
  const commands: EditorDocumentCommand[] = [];
  for (const address of getViewRangeAddresses(range, selectedRows)) {
    if (getVisualCellSpan(sheet, address.rowIndex, address.colIndex).hidden) continue;
    commands.push({ type: "update-cell", address, source: "", mode: includeModifiers ? "source" : "raw" });
  }
  return commands.length > 0 ? { type: "batch", commands } : undefined;
}

export function createVisiblePasteCommand(
  selected: CellAddress,
  range: ReturnType<typeof getSelectionRange>,
  selectedRows: readonly number[],
  displayedRows: readonly number[],
  matrix: string[][],
  singleValue: string | undefined
): EditorDocumentCommand {
  if (singleValue !== undefined && getCellRangeSize(range).cells > 1) {
    return {
      type: "batch",
      commands: getViewRangeAddresses(range, selectedRows).map((address) => ({
        type: "update-cell",
        address,
        source: singleValue,
        mode: "source"
      }))
    };
  }
  const startPosition = displayedRows.indexOf(selected.rowIndex);
  const commands: EditorDocumentCommand[] = [];
  for (const [rowOffset, values] of matrix.entries()) {
    const rowIndex = displayedRows[startPosition + rowOffset];
    if (rowIndex === undefined) break;
    for (const [colOffset, source] of values.entries()) {
      commands.push({
        type: "update-cell",
        address: { ...selected, rowIndex, colIndex: selected.colIndex + colOffset },
        source,
        mode: "source"
      });
    }
  }
  return { type: "batch", commands };
}

export function visiblePasteFits(selected: CellAddress, displayedRows: readonly number[], columnCount: number, matrix: readonly string[][]): boolean {
  const start = displayedRows.indexOf(selected.rowIndex);
  return start >= 0 && start + matrix.length <= displayedRows.length && matrix.every((row) => row.length + selected.colIndex <= columnCount);
}

export function isVisiblePasteCompatibleWithMergedCells(sheet: EditorSheet, selected: CellAddress, displayedRows: readonly number[], matrix: readonly string[][]): boolean {
  const startPosition = displayedRows.indexOf(selected.rowIndex);
  return (
    startPosition >= 0 &&
    matrix.every((values, rowOffset) => {
      const rowIndex = displayedRows[startPosition + rowOffset];
      return rowIndex === undefined || isPasteCompatibleWithMergedCells(sheet, { ...selected, rowIndex }, [values]);
    })
  );
}

export function getActiveGridCellId(
  selected: CellAddress,
  selectedDefaultCol: number | null,
  displayedRowIndices: readonly number[],
  visibleColumnCount: number
): string | undefined {
  return selectedDefaultCol === null && displayedRowIndices.includes(selected.rowIndex) && visibleColumnCount > 0 ? getGridCellId(selected) : undefined;
}

export function getViewCommandTarget(
  scope: ModifierScope,
  selected: CellAddress,
  range: ReturnType<typeof getSelectionRange>,
  rowIndices: readonly number[],
  sheetIndex: number
): EditorCommandTarget {
  if (scope === "cell") return { scope: "cell", addresses: getViewRangeAddresses(range, rowIndices) };
  if (scope === "row") return { scope: "row", addresses: rowIndices.map((rowIndex) => ({ ...selected, rowIndex })) };
  return {
    scope: "column",
    sheetIndex,
    colIndexes: Array.from({ length: range.endCol - range.startCol + 1 }, (_, offset) => range.startCol + offset)
  };
}

export function getViewSelectionAvailability(enabled: boolean, rows: readonly number[], rowIndex: number, defaultColumn: number | null) {
  const selectionUnavailable = enabled && defaultColumn === null && !rows.includes(rowIndex);
  return { selectionUnavailable, controlsDisabled: defaultColumn !== null || selectionUnavailable };
}
