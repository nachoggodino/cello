import { plainCellText } from "../../core/src/shared/display.js";
import { projectTableView, viewCell } from "../../core/src/shared/table-view-engine.js";
import type { ViewColumnRule } from "../../core/src/internal.js";
import { inferType } from "../../core/src/shared/utils.js";
import type { ComputedCellValues, EditorSheet } from "./model.js";
import { getCellAddressKey } from "./semantic-evaluation.js";
import { isMergeToken } from "./source.js";

export function projectEditorSheetView(sheet: EditorSheet, sheetIndex: number, rules: readonly ViewColumnRule[], computedValues: ComputedCellValues) {
  return projectTableView(
    sheet.rows.map((row, rowIndex) => ({
      rowIndex,
      header: row.kind === "header",
      cells: row.cells.map((cell, colIndex) => {
        if (cell.literalValue !== undefined) return viewCell(cell.literalValue, sheet.format.kind === "markdown" ? plainCellText(cell.raw) : String(cell.literalValue ?? ""));
        const raw = cell.raw;
        const computed = raw.startsWith("=") ? computedValues[getCellAddressKey({ sheetIndex, rowIndex, colIndex })] : undefined;
        const value = computed !== undefined ? computed : isMergeToken(raw) ? null : inferType(raw).parsed;
        return viewCell(value, typeof value === "string" ? plainCellText(value) : "");
      })
    })),
    rules
  );
}

export function hasEditorVerticalMerges(sheet: EditorSheet): boolean {
  return sheet.format.kind === "cello" && sheet.rows.some((row) => row.cells.some((cell) => cell.raw === "^"));
}
