import type { SheetNode, WorkbookAst } from "../../core/src/internal.js";
import type { RowNode, VisualMetadata } from "../../core/src/shared/types.js";
import type { EditorCell, EditorRow, EditorSheet, EditorWorkbook } from "./model.js";
import { DEFAULT_SHEET_NAME } from "./options.js";
import { parseCellSource } from "./source.js";

export function createEditorWorkbookFromAst(ast: WorkbookAst): EditorWorkbook {
  const sheets = ast.sheets.map(sheet => createEditorSheetFromAst(sheet));

  return {
    aliases: ast.aliases,
    sheets: sheets.length > 0 ? sheets : [createBlankSheet(DEFAULT_SHEET_NAME)]
  };
}

/** Materialize each sheet independently through bounded native row queries. */
export function createEditorWorkbookFromProjection(metadata: VisualMetadata, readRows: (sheet: number, rowCount: number) => RowNode[]): EditorWorkbook {
  const sheets = metadata.sheets.map(({ sheet, rowCount }, index) => {
    const model = createEditorSheetFromAst(sheet);
    let rows: EditorRow[] | undefined;
    Object.defineProperty(model, "rows", {
      enumerable: true, configurable: true,
      get: () => rows ??= readRows(index, rowCount).map(row => createEditorRowFromAst(sheet, row))
    });
    return model;
  });
  return { aliases: metadata.aliases, sheets: sheets.length ? sheets : [createBlankSheet(DEFAULT_SHEET_NAME)] };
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
    rows: sheet.rows.map(row => createEditorRowFromAst(sheet, row))
  };
}

function createEditorRowFromAst(sheet: SheetNode, row: RowNode): EditorRow {
  return {
    kind: row.kind,
    modifiers: row.modifiers,
    cells: row.cells.map(cell => {
      if (sheet.format.kind !== "cello") return { raw: cell.raw, modifiers: [], literalValue: cell.value };
      if (row.kind === "header") return { raw: cell.raw, modifiers: cell.modifiers };
      return { raw: cell.formula ?? (cell.modifiers.length ? parseCellSource(cell.raw).raw : cell.raw), modifiers: cell.modifiers };
    })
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
