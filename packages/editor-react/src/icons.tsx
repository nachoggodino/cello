export type EditorIconName =
  | "currency"
  | "digits"
  | "removeRow"
  | "removeColumn"
  | "unmerge"
  | "column"
  | "filter"
  | "format"
  | "mergeLeft"
  | "mergeUp"
  | "picker"
  | "paint"
  | "row"
  | "sheet"
  | "sheetPlus"
  | "trash"
  | "save"
  | "clear"
  | "close";

const paths: Record<EditorIconName, string> = {
  currency: "M19 12a7 7 0 1 1-14 0 7 7 0 1 1 14 0M7 7 4 4m13 3 3-3M7 17l-3 3m13-3 3 3",
  digits: "M2 18h.3M6 9a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM16 9a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z",
  removeRow: "M3 3h18v10H3zM3 8h18M12 3v10M9 19h6",
  removeColumn: "M3 3h10v18H3zM8 3v18M3 12h10M16 12h6",
  unmerge: "M2 5h20v14H2zM12 5v14M9 12H4l2-2m-2 2 2 2m9-2h5l-2-2m2 2-2 2",
  save: "M5 3h12l4 4v14H3V3zM7 3v6h10V3M7 21v-8h10v8",
  clear: "M4 13l9-10 8 8-9 10H8zM8 9l8 8M12 21h9",
  close: "M6 6l12 12M18 6L6 18",
  column: "M3 3h10v18H3zM8 3v18M3 12h10M16 12h6m-3-3v6",
  filter: "M4 5h16l-6 7v5l-4 2v-7z",
  format: "M8 7h8M8 12h6M8 17h10M5 7h.01M5 12h.01M5 17h.01",
  mergeLeft: "M2 5h20v14H2zM4 12h6l-3-3m3 3-3 3m13-3h-6l3-3m-3 3 3 3",
  mergeUp: "M5 2h14v20H5zM12 4v6L9 7m3 3 3-3m-3 13v-6l-3 3m3-3 3 3",
  picker: "M14 5l5 5M16 7l3-3a2 2 0 0 1 3 3l-3 3M14 7 4 17l-1 4 4-1L17 10",
  paint: "M5 13l6-6 6 6-6 6zM14 4l6 6M4 20h16",
  row: "M3 3h18v10H3zM3 8h18M12 3v10M9 19h6m-3-3v6",
  sheet: "M6 3h9l5 5v13H6zM14 3v6h6M9 14h8M9 18h8",
  sheetPlus: "M6 3h9l5 5v13H6zM14 3v6h6M10 16h6M13 13v6",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3"
};

export function EditorIcon({ name }: { name: EditorIconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={paths[name]} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
    </svg>
  );
}
