import type { InferredType } from "./types.js";

export interface TableViewCellValue {
  display: string;
  type: InferredType;
  value: string | number | boolean | null;
}

export function viewCell(value: string | number | boolean | null, plainText: string): TableViewCellValue {
  if (value === null) return { display: "", type: "empty", value };
  if (typeof value === "number") return { display: String(value), type: "number", value };
  if (typeof value === "boolean") return { display: String(value), type: "boolean", value };
  return { display: plainText, type: "text", value };
}

export interface TableViewRow {
  rowIndex: number;
  header: boolean;
  cells: TableViewCellValue[];
}

export interface TableViewProjection {
  visibleRowIndices: number[];
  hiddenRowCount: number;
}
