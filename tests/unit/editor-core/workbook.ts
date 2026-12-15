import { type CreateEditorWorkbookOptions, type EditorWorkbook } from "@cello/editor-core";
import { createTestSession } from "../../native-editor.js";
import { emitEditorSheet } from "../../../packages/editor-core/src/syntax-emitter.js";

export function createEditorWorkbook(source: string, options?: CreateEditorWorkbookOptions): EditorWorkbook {
  return createTestSession({ source, ...options }).getSnapshot().document.workbook;
}

export function emitWorkbookForTest(workbook: EditorWorkbook): string {
  return workbook.sheets.map(emitEditorSheet).join("\n\n");
}
