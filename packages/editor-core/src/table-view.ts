import type { EditorSheet } from "./model.js";

export function hasEditorVerticalMerges(sheet: EditorSheet): boolean {
  return sheet.format.kind === "cello" && sheet.rows.some((row) => row.cells.some((cell) => cell.raw === "^"));
}
