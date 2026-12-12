import { applyWorkbookPatch } from "./document.js";
import { reduceEditorDocumentCommand } from "./document-command-reducer.js";
import type { EditorDocumentCommand } from "./document-command-model.js";
import { getVisibleColumnCount } from "./selectors.js";
import { isMergeToken } from "./source.js";
import type { EditorCommandResult, EditorDocument, EditorSheet } from "./model.js";
import type { CreateEditorWorkbookOptions } from "./options.js";
import { validateEditorDocumentCommand } from "./validate-command.js";

/** Executes an in-memory editor command against source and verifies its semantic postcondition. */
export function executeEditorCommand(document: EditorDocument, command: EditorDocumentCommand, options: CreateEditorWorkbookOptions = {}): EditorCommandResult {
  return executeWithViewLocks(document, command, options, () => false);
}

/** Check the proposed structure once, including range edits and batches. */
export function executeWithViewLocks(
  document: EditorDocument,
  command: EditorDocumentCommand,
  options: CreateEditorWorkbookOptions,
  locked: (sheet: EditorSheet, index: number) => boolean
): EditorCommandResult {
  const validationMessage = validateEditorDocumentCommand(document.workbook, command);
  if (validationMessage) {
    return {
      ok: false,
      reason: "invalid-command",
      message: validationMessage,
      document
    };
  }
  const nextWorkbook = reduceEditorDocumentCommand(document.workbook, command);
  for (const [index, sheet] of document.workbook.sheets.entries()) {
    const next = nextWorkbook.sheets[index];
    if (next && next !== sheet && locked(sheet, index) && structureChanged(sheet, next)) {
      return { ok: false, reason: "invalid-command", message: "Turn off the active table view before inserting rows or columns or changing merges.", document };
    }
  }
  return applyWorkbookPatch(document, nextWorkbook, options);
}

function structureChanged(before: EditorSheet, after: EditorSheet): boolean {
  if (before.rows.length !== after.rows.length || getVisibleColumnCount(before) !== getVisibleColumnCount(after)) return true;
  return after.rows.some((row, index) => {
    const original = before.rows[index];
    if (!original || original.kind !== row.kind) return true;
    if (original === row || before.format.kind !== "cello") return false;
    return row.cells.some((cell, col) => {
      const previous = original.cells[col]?.raw ?? "";
      return previous !== cell.raw && (isMergeToken(previous) || isMergeToken(cell.raw.trim()));
    });
  });
}
