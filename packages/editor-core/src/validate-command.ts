import type { EditorDocumentCommand } from "./document-command-model.js";
import type { EditorWorkbook } from "./model.js";
import { reduceEditorDocumentCommand } from "./document-command-reducer.js";
import { validateEditorLeaf } from "./validate-leaf.js";
import { parseViewFilter } from "../../core/src/shared/table-view-engine.js";

export function validateEditorDocumentCommand(workbook: EditorWorkbook,command: EditorDocumentCommand): string | undefined {
  return command.type === "batch" ? validateBatch(workbook,command.commands) : validateEditorLeaf(workbook,command,source=>!!parseViewFilter(source));
}

function validateBatch(workbook: EditorWorkbook, commands: EditorDocumentCommand[]): string | undefined {
  if (commands.length === 0) {
    return "A batch must contain at least one command.";
  }
  let current = workbook;
  for (const [index, command] of commands.entries()) {
    const message = validateEditorDocumentCommand(current, command);
    if (message) {
      return `Batch command ${index + 1}: ${message}`;
    }
    current = reduceEditorDocumentCommand(current, command);
  }
  return undefined;
}

