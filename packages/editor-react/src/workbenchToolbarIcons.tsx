export type IconName =
  | "book"
  | "github"
  | "file"
  | "folder"
  | "check"
  | "chevron"
  | "column"
  | "collapse"
  | "copy"
  | "download"
  | "external"
  | "format"
  | "mergeLeft"
  | "mergeUp"
  | "paint"
  | "reset"
  | "row"
  | "sheet"
  | "trash"
  | "x";

const paths: Record<IconName, string> = {
  github: "M9 19c-4 1-4-2-6-2m12 4v-3c0-1 0-2 1-2 3 0 5-2 5-5 0-2-1-3-2-4 0-1 0-2-1-3-2 0-3 1-4 1-2-1-4-1-6 0-1 0-2-1-4-1-1 1-1 2-1 3-1 1-2 2-2 4 0 3 2 5 5 5 1 0 1 1 1 2v3",
  file: "M5 3h9l5 5v13H5zM14 3v6h5M8 13h8M8 17h8",
  folder: "M3 6h7l2 2h9v12H3z",
  book: "M4 6.5h7a3 3 0 0 1 3 3v9a3 3 0 0 0-3-3H4zM20 6.5h-7a3 3 0 0 0-3 3v9a3 3 0 0 1 3-3h7z",
  check: "M5 13l4 4L19 7",
  chevron: "M7 10l5 5 5-5",
  column: "M5 4h14M7 8h4v12H7zM13 8h4v12h-4z",
  collapse: "M3 5v14M21 5v14M5 12h6m-3-3 3 3-3 3M19 12h-6m3-3-3 3 3 3",
  copy: "M9 9h9v11H9zM6 15H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v1",
  download: "M12 4v9m0 0 4-4m-4 4-4-4M5 18h14",
  external: "M14 4h6v6M20 4l-9 9M11 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-5",
  format: "M3 5v14M21 5v14M10 12H5m3-3-3 3 3 3M14 12h5m-3-3 3 3-3 3",
  mergeLeft: "M4 8h16M4 16h16M10 4v16M14 12H6m0 0 3-3m-3 3 3 3",
  mergeUp: "M8 4v16M16 4v16M4 10h16M12 14V6m0 0-3 3m3-3 3 3",
  paint: "M5 13l6-6 6 6-6 6zM14 4l6 6M4 20h16",
  reset: "M12 5V2L8 6l4 4V7a5 5 0 1 1-5 5H5a7 7 0 1 0 7-7Z",
  row: "M4 5v14M8 7h12v4H8zM8 13h12v4H8z",
  sheet: "M6 3h9l5 5v13H6zM14 3v6h6M9 14h8M9 18h8",
  trash: "M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3",
  x: "M6 6l12 12M18 6 6 18"
};

export function ToolbarIcon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={paths[name]} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
    </svg>
  );
}
