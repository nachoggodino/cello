import type { SheetNode, WorkbookAst } from "../../core/src/internal.js";
import type { EditorCell, EditorRow, EditorSheet, EditorWorkbook } from "./model.js";
import { DEFAULT_SHEET_NAME } from "./options.js";
import { parseCellSource } from "./source.js";

export function createEditorWorkbookFromAst(ast: WorkbookAst): EditorWorkbook {
  const sheets = ast.sheets.map(createEditorSheetFromAst);

  return {
    aliases: ast.aliases,
    sheets: sheets.length > 0 ? sheets : [createBlankSheet(DEFAULT_SHEET_NAME)]
  };
}

function createEditorSheetFromAst(sheet: SheetNode): EditorSheet {
  return {
    name: sheet.name,
    format: sheet.format,
    layout: sheet.layout,
    views: sheet.views,
    ...(sheet.format.kind === "json" && sheet.format.path ? { externalSource: { path: sheet.format.path, status: "unresolved" } } : {}),
    defaults: sheet.columns.map((column) => {
      const source = column.modifiers.find((modifier) => modifier.key === "default")?.value ?? "";
      return source ? parseCellSource(source) : createBlankCell();
    }),
    rows: sheet.rows.map((row) => ({
      kind: row.kind,
      modifiers: row.modifiers,
      cells: row.cells.map((cell) => {
        if (sheet.format.kind !== "cello") return { raw: cell.raw, modifiers: [], literalValue: cell.value };
        if (row.kind === "header") return { raw: cell.raw, modifiers: cell.modifiers };
        return { raw: cell.formula ?? (cell.modifiers.length ? parseCellSource(cell.raw).raw : cell.raw), modifiers: cell.modifiers };
      })
    }))
  };
}

export function createBlankSheet(name: string): EditorSheet {
  return {
    name,
    format: { kind: "cello" },
    layout: {},
    defaults: [],
    views: [],
    rows: []
  };
}

export function createBlankRow(columnCount: number): EditorRow {
  return {
    kind: "data",
    modifiers: [],
    cells: Array.from({ length: Math.max(columnCount, 0) }, () => createBlankCell())
  };
}

export function createHeaderRow(columnCount: number): EditorRow {
  return {
    kind: "header",
    modifiers: [],
    cells: Array.from({ length: Math.max(columnCount, 0) }, () => createBlankCell())
  };
}

export function createBlankCell(): EditorCell {
  return { raw: "", modifiers: [] };
}
