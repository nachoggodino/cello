import type { VisualMetadata, VisualRowNode } from "../../core/src/shared/types.js";
import type { EditorCell, EditorRow, EditorSheet, EditorWorkbook } from "./model.js";
import { DEFAULT_SHEET_NAME } from "./options.js";

/** Only presentation projection; Rust supplies lexical content and defaults. */
export function createEditorWorkbookFromProjection(metadata: VisualMetadata, readRows: (sheet: number, rowCount: number) => VisualRowNode[]): EditorWorkbook {
  const sheets: EditorSheet[] = metadata.sheets.map(({ sheet, defaults, rowCount }, index) => {
    const model: EditorSheet = {
      name: sheet.name,
      format: sheet.format,
      layout: sheet.layout,
      views: sheet.views,
      ...(sheet.format.kind === "json" && sheet.format.path ? { externalSource: { path: sheet.format.path, status: "unresolved" } } : {}),
      defaults,
      rows: []
    };
    let rows: EditorRow[] | undefined;
    Object.defineProperty(model, "rows", {
      enumerable: true, configurable: true,
      get: () => rows ??= readRows(index, rowCount).map(row => ({
        kind: row.kind,
        modifiers: row.modifiers,
        cells: row.cells.map(cell => sheet.format.kind === "cello"
          ? { raw: cell.formula ?? cell.content ?? cell.raw, modifiers: cell.modifiers }
          : { raw: cell.raw, modifiers: [], literalValue: cell.value })
      }))
    });
    return model;
  });
  return { aliases: metadata.aliases, sheets: sheets.length ? sheets : [createBlankSheet(DEFAULT_SHEET_NAME)] };
}

function createBlankSheet(name: string): EditorSheet {
  return { name, format: { kind: "cello" }, layout: {}, defaults: [], views: [], rows: [] };
}

export function createBlankRow(columnCount: number): EditorRow {
  return { kind: "data", modifiers: [], cells: Array.from({ length: Math.max(columnCount, 0) }, () => createBlankCell()) };
}

export function createBlankCell(): EditorCell {
  return { raw: "", modifiers: [] };
}
