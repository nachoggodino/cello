import type { SheetView } from "./types.js";

export type { TableViewCellValue, TableViewProjection, TableViewRow } from "./table-view-engine.js";

/** Presentation selection of an already parsed default view. */
export function findDefaultView(views: readonly SheetView[]): SheetView | undefined {
  return views.find((view) => view.default);
}
