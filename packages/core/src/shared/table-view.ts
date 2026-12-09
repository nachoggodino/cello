import type { SheetNode, SheetView, ViewColumnRule } from "./types.js";

export { matchesViewFilter, parseViewFilter, projectTableView } from "./table-view-engine.js";
export type { ParsedViewFilter, TableViewCellValue, TableViewProjection, TableViewRow } from "./table-view-engine.js";

export function hasVerticalMerges(sheet: Pick<SheetNode, "rows">): boolean {
  return sheet.rows.some((row) => row.cells.some((cell) => cell.kind === "merge-up" || cell.rowspan > 1));
}

export function findDefaultView(views: readonly SheetView[]): SheetView | undefined {
  return views.find((view) => view.default);
}

/** Returns the source-canonical rules without semantically empty trailing columns. */
export function canonicalizeViewColumns(rules: readonly ViewColumnRule[]): ViewColumnRule[] {
  let end = rules.length;
  while (end > 0 && !rules[end - 1]?.filter && !rules[end - 1]?.sort) end -= 1;
  return rules.slice(0, end).map((rule) => ({ ...rule }));
}
