import { createEditorDocument, type CreateEditorWorkbookOptions, type EditorWorkbook } from "@cello/editor-core";
import { emitEditorSheet } from "../../../packages/editor-core/src/syntax-emitter.js";

export function createEditorWorkbook(source: string, options?: CreateEditorWorkbookOptions): EditorWorkbook {
  return createEditorDocument(source, options).workbook;
}

export function emitWorkbookForTest(workbook: EditorWorkbook): string {
  return workbook.sheets.map(emitEditorSheet).join("\n\n");
}
