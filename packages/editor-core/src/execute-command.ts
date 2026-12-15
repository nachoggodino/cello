import { applyWorkbookPatch } from "./document.js";
import { reduceEditorDocumentCommand } from "./document-command-reducer.js";
import { validateEditorDocumentCommand } from "./validate-command.js";
import type { ViewColumnRule } from "../../core/src/shared/types.js";
import type { TableViewProjection } from "../../core/src/shared/table-view-engine.js";
import type { ComputedCellValues, EditorCommandResult, EditorDocument } from "./model.js";
import type { EditorDocumentCommand } from "./document-command-model.js";
import type { CreateEditorWorkbookOptions } from "./options.js";

export type ProjectEditorView = (source: string, sheet: number, rules: readonly ViewColumnRule[], computed: ComputedCellValues) => TableViewProjection | undefined;
export type RenderEditorBody = (source: string, computed: ComputedCellValues, interactive: boolean, hosted: boolean) => string | undefined;

/** Reference-only command used by the remaining workbook unit tests. */
export function executeEditorCommand(document: EditorDocument, command: EditorDocumentCommand, options: CreateEditorWorkbookOptions = {}): EditorCommandResult {
  const message = validateEditorDocumentCommand(document.workbook, command);
  if (message) return { ok: false, reason: "invalid-command", message, document };
  return applyWorkbookPatch(document, reduceEditorDocumentCommand(document.workbook, command), options);
}
