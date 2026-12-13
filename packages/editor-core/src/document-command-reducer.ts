import {
  addColumn,
  addRow,
  addSheet,
  changeScopedModifiers,
  ensureColumnHeaderRow,
  mergeCell,
  removeSheet,
  renameSheet,
  setColumnWidth,
  setModifierValue,
  setRowHeight,
  setSheetColumnsMode,
  setSheetRowsMode,
  toggleColumnFit,
  toggleModifier,
  toggleRowWrap,
  updateCellContentSource,
  updateCellRaw,
  updateCellSource,
  updateDefaultCellSource
} from "./commands.js";
import type { EditorCommandTarget, EditorDocumentCommand } from "./document-command-model.js";
import type { EditorWorkbook } from "./model.js";
import { clearRange, clearRangeAll, fillRange, pasteMatrixAt } from "./ranges.js";
import { getCellAt, getLayoutHeaderIndex } from "./selectors.js";
import { composeCellSource, getCellContentText, parseCellSource } from "./source.js";

// Exhaustive command dispatch is clearer here than scattering one discriminated union across handlers.
// eslint-disable-next-line complexity
export function reduceEditorDocumentCommand(workbook: EditorWorkbook, command: EditorDocumentCommand): EditorWorkbook {
  switch (command.type) {
    case "update-cell":
      return reduceCellUpdate(workbook, command);
    case "update-default": {
      const current = command.ensureHeader ? ensureColumnHeaderRow(workbook, command.sheetIndex).workbook : workbook;
      return updateDefaultCellSource(current, command.sheetIndex, command.colIndex, command.source);
    }
    case "update-header": {
      const resolution = ensureColumnHeaderRow(workbook, command.sheetIndex);
      return updateCellContentSource(
        resolution.workbook,
        {
          sheetIndex: command.sheetIndex,
          rowIndex: resolution.headerRowIndex,
          colIndex: command.colIndex
        },
        command.source
      );
    }
    case "update-modifiers":
      return updateTargetModifiers(workbook, command.target, command.source);
    case "toggle-modifier":
      return applyScopedModifierChange(workbook, command.target, (modifiers) => toggleModifier(modifiers, command.key));
    case "set-color":
    case "set-tone":
      return applyScopedModifierChange(workbook, command.target, (modifiers) => setModifierValue(modifiers, command.type === "set-tone" ? "tone" : command.key, command.value));
    case "set-sheet-columns":
      return setSheetColumnsMode(workbook, command.sheetIndex, command.mode);
    case "set-sheet-rows":
      return setSheetRowsMode(workbook, command.sheetIndex, command.mode);
    case "toggle-column-fit":
    case "set-column-width": {
      const { sheetIndex, colIndex } = command;
      const header = ensureColumnHeaderRow(workbook, sheetIndex);
      const row = getLayoutHeaderIndex(header.workbook.sheets[sheetIndex], colIndex) ?? header.headerRowIndex;
      return command.type === "toggle-column-fit"
        ? toggleColumnFit(header.workbook, sheetIndex, row, colIndex)
        : setColumnWidth(header.workbook, sheetIndex, row, colIndex, command.value);
    }
    case "toggle-row-wrap":
      return toggleRowWrap(workbook, command.address);
    case "set-row-height":
      return setRowHeight(workbook, command.address, command.value);
    case "merge-cell":
      return mergeCell(workbook, command.address, command.direction);
    case "save-view":
      return saveView(workbook, command);
    case "add-row":
      return addRow(workbook, command.sheetIndex, command.afterRowIndex);
    case "add-column":
      return addColumn(workbook, command.sheetIndex, command.afterColIndex);
    case "add-sheet":
      return addSheet(workbook);
    case "remove-sheet":
      return removeSheet(workbook, command.sheetIndex);
    case "rename-sheet":
      return renameSheet(workbook, command.sheetIndex, command.name);
    case "clear-range":
      return command.includeModifiers ? clearRangeAll(workbook, command.range) : clearRange(workbook, command.range);
    case "fill-range":
      return fillRange(workbook, command.range, command.source);
    case "paste-matrix":
      return pasteMatrixAt(workbook, command.start, command.matrix);
    case "batch":
      return command.commands.reduce(reduceEditorDocumentCommand, workbook);
  }
}

function saveView(workbook: EditorWorkbook, command: Extract<EditorDocumentCommand, { type: "save-view" }>): EditorWorkbook {
  const view = { name: command.name.trim(), default: false, columns: command.columns };
  return {
    ...workbook,
    sheets: workbook.sheets.map((sheet, index) => (index === command.sheetIndex ? { ...sheet, views: [...sheet.views, view] } : sheet))
  };
}

function reduceCellUpdate(workbook: EditorWorkbook, command: Extract<EditorDocumentCommand, { type: "update-cell" }>): EditorWorkbook {
  if (command.mode === "raw") {
    return updateCellRaw(workbook, command.address, command.source);
  }
  return command.mode === "content" ? updateCellContentSource(workbook, command.address, command.source) : updateCellSource(workbook, command.address, command.source);
}

function applyScopedModifierChange(workbook: EditorWorkbook, target: EditorCommandTarget, transform: Parameters<typeof changeScopedModifiers>[3]): EditorWorkbook {
  if (target.scope !== "column") {
    return target.addresses.reduce((current, address) => changeScopedModifiers(current, target.scope, address, transform), workbook);
  }
  const header = ensureColumnHeaderRow(workbook, target.sheetIndex);
  return target.colIndexes.reduce(
    (current, colIndex) => changeScopedModifiers(current, "column", { sheetIndex: target.sheetIndex, rowIndex: header.headerRowIndex, colIndex }, transform),
    header.workbook
  );
}

function updateTargetModifiers(workbook: EditorWorkbook, target: EditorCommandTarget, source: string): EditorWorkbook {
  if (target.scope !== "cell") {
    const { modifiers } = parseCellSource(`cell${source}`);
    return applyScopedModifierChange(workbook, target, () => modifiers);
  }
  return target.addresses.reduce((current, address) => {
    const content = getCellContentText(getCellAt(current.sheets[address.sheetIndex], address.rowIndex, address.colIndex));
    return updateCellSource(current, address, composeCellSource(content, source));
  }, workbook);
}
