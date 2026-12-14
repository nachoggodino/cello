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

export interface ParsedViewFilter {
  kind: "contains" | "wildcard" | "compare" | "exact" | "blank" | "not-blank";
  source: string;
  operator?: ">" | ">=" | "<" | "<=";
  operand?: number | string;
}

export function parseViewFilter(source: string): ParsedViewFilter | undefined {
  const query = source.trim();
  if (!query) return undefined;
  const lower = normalizeViewText(query);
  if (lower === "is:blank") return { kind: "blank", source: query };
  if (lower === "is:notblank") return { kind: "not-blank", source: query };
  const comparison = query.match(/^(>=|<=|>|<)\s*(.*)$/);
  if (comparison) {
    return parseComparisonFilter(query, comparison);
  }
  if (query.startsWith("=")) return { kind: "exact", source: query, operand: query.slice(1).trim() };
  return { kind: query.includes("*") ? "wildcard" : "contains", source: query, operand: query };
}

function parseComparisonFilter(query: string, comparison: RegExpMatchArray): ParsedViewFilter | undefined {
  const sourceOperand = comparison[2]?.trim() ?? "";
  const operand = Number(sourceOperand);
  if (!sourceOperand || !Number.isFinite(operand)) return undefined;
  return { kind: "compare", source: query, operator: comparison[1] as ">" | ">=" | "<" | "<=", operand };
}

function normalizeViewText(value: string): string {
  return value.toLowerCase();
}

