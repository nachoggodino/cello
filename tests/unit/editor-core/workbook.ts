import { type CreateEditorWorkbookOptions, type EditorWorkbook } from "@cello/editor-core";
import { createTestSession } from "../../native-editor.js";

export function createEditorWorkbook(source: string, options?: CreateEditorWorkbookOptions): EditorWorkbook {
  return createTestSession({ source, ...options }).getSnapshot().document.workbook;
}
