import type { EditorSheet } from "./model.js";

export function hasEditorVerticalMerges(sheet: EditorSheet): boolean {
  return sheet.hasVerticalMerges === true;
}
