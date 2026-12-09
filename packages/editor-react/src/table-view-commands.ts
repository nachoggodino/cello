import { getVisibleColumnCount, isMergeToken, parseCellSource } from "../../editor-core/src/internal.js";
import type { CellAddress, EditorCommandTarget, EditorDocumentCommand, EditorSheet, EditorWorkbook } from "../../editor-core/src/internal.js";

const structuralEditMessage = "Turn off the active table view before inserting rows or columns or changing merges.";

interface LockedSheet {
  sheet: EditorSheet;
  sheetIndex: number;
  columnCount: number;
  headerRowIndex: number;
}

export function validateTableViewCommand(workbook: EditorWorkbook, command: EditorDocumentCommand, lockedSheetIndex: number | undefined): string | undefined {
  if (lockedSheetIndex === undefined) return undefined;
  const sheet = workbook.sheets[lockedSheetIndex];
  if (!sheet) return undefined;
  const locked = { sheet, sheetIndex: lockedSheetIndex, columnCount: getVisibleColumnCount(sheet), headerRowIndex: sheet.rows.findIndex((row) => row.kind === "header") };
  return changesTableStructure(locked, command) ? structuralEditMessage : undefined;
}

function changesTableStructure(locked: LockedSheet, command: EditorDocumentCommand): boolean {
  if ("sheetIndex" in command) return command.sheetIndex === locked.sheetIndex && changesSheetStructure(locked, command);
  switch (command.type) {
    case "batch":
      return command.commands.some((child) => changesTableStructure(locked, child));
    case "merge-cell":
      return command.address.sheetIndex === locked.sheetIndex;
    case "update-cell":
      return changesCellStructure(locked, command.address, command.source);
    case "update-modifiers":
    case "toggle-modifier":
    case "set-color":
    case "set-tone":
      return addsHeaderThroughTarget(locked, command.target);
    default:
      return false;
  }
}

function changesSheetStructure(locked: LockedSheet, command: Extract<EditorDocumentCommand, { sheetIndex: number }>): boolean {
  switch (command.type) {
    case "add-column":
    case "add-row":
      return true;
    case "update-header":
      return changesCellStructure(locked, { ...command, rowIndex: locked.headerRowIndex }, command.source);
    case "update-default":
      return Boolean(command.ensureHeader) && locked.headerRowIndex < 0;
    case "toggle-column-fit":
    case "set-column-width":
      return locked.headerRowIndex < 0;
    default:
      return false;
  }
}

function changesCellStructure(locked: LockedSheet, address: CellAddress, source: string): boolean {
  if (address.sheetIndex !== locked.sheetIndex) return false;
  const row = locked.sheet.rows[address.rowIndex];
  if (!row || address.colIndex >= locked.columnCount) return true;
  if (locked.sheet.format.kind !== "cello") return false;
  const before = row.cells[address.colIndex]?.raw ?? "";
  const after = parseCellSource(source).raw.trim();
  return before !== after && (isMergeToken(before) || isMergeToken(after));
}

function addsHeaderThroughTarget(locked: LockedSheet, target: EditorCommandTarget): boolean {
  return target.scope === "column" && target.sheetIndex === locked.sheetIndex && locked.headerRowIndex < 0;
}
