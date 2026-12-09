import type { InferredType, ViewColumnRule, ViewSortDirection } from "./types.js";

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

interface ActiveViewFilter {
  colIndex: number;
  filter: ParsedViewFilter;
}

const viewCollator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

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

export function matchesViewFilter(cell: TableViewCellValue, source: string): boolean {
  const filter = parseViewFilter(source);
  if (!filter) return source.trim().length === 0;
  return matchesParsedViewFilter(cell, filter);
}

function matchesParsedViewFilter(cell: TableViewCellValue, filter: ParsedViewFilter): boolean {
  const display = cell.display.trim();
  if (filter.kind === "blank") return display.length === 0 || cell.value === null;
  if (filter.kind === "not-blank") return display.length > 0 && cell.value !== null;
  if (filter.kind === "compare") return matchesComparison(cell, filter);
  const normalized = normalizeViewText(display);
  const operand = normalizeViewText(String(filter.operand ?? ""));
  if (filter.kind === "exact") return normalized === operand;
  if (filter.kind === "contains") return normalized.includes(operand);
  return matchesWildcard(normalized, operand);
}

function matchesComparison(cell: TableViewCellValue, filter: ParsedViewFilter): boolean {
  if (cell.type !== "number" || typeof cell.value !== "number") return false;
  const value = cell.value;
  const operand = filter.operand as number;
  if (!Number.isFinite(value)) return false;
  if (filter.operator === ">") return value > operand;
  if (filter.operator === ">=") return value >= operand;
  if (filter.operator === "<") return value < operand;
  return value <= operand;
}

export function projectTableView(rows: readonly TableViewRow[], rules: readonly ViewColumnRule[]): TableViewProjection {
  const activeFilters = rules.flatMap((rule, colIndex): ActiveViewFilter[] => {
    if (!rule.filter) return [];
    const filter = parseViewFilter(rule.filter);
    return filter ? [{ colIndex, filter }] : [];
  });
  const sort = rules.flatMap((rule, colIndex) => (rule.sort ? [{ colIndex, direction: rule.sort }] : []))[0];
  const visible: number[] = [];
  let hiddenRowCount = 0;
  for (const section of splitSections(rows)) {
    if (section.header) visible.push(section.header.rowIndex);
    const matching = section.data.filter((row) => activeFilters.every(({ colIndex, filter }) => matchesParsedViewFilter(row.cells[colIndex] ?? emptyCell, filter)));
    hiddenRowCount += section.data.length - matching.length;
    if (sort) matching.sort((left, right) => compareRows(left, right, sort.colIndex, sort.direction));
    visible.push(...matching.map((row) => row.rowIndex));
  }
  return { visibleRowIndices: visible, hiddenRowCount };
}

const emptyCell: TableViewCellValue = { display: "", type: "empty", value: null };

function splitSections(rows: readonly TableViewRow[]): Array<{ header?: TableViewRow; data: TableViewRow[] }> {
  const sections: Array<{ header?: TableViewRow; data: TableViewRow[] }> = [];
  let current: { header?: TableViewRow; data: TableViewRow[] } = { data: [] };
  for (const row of rows) {
    if (row.header) {
      if (current.header || current.data.length > 0) sections.push(current);
      current = { header: row, data: [] };
    } else {
      current.data.push(row);
    }
  }
  if (current.header || current.data.length > 0) sections.push(current);
  return sections;
}

function compareRows(left: TableViewRow, right: TableViewRow, colIndex: number, direction: ViewSortDirection): number {
  const a = left.cells[colIndex] ?? emptyCell;
  const b = right.cells[colIndex] ?? emptyCell;
  const aBlank = isBlankViewCell(a);
  const bBlank = isBlankViewCell(b);
  if (aBlank || bBlank) return aBlank === bBlank ? left.rowIndex - right.rowIndex : aBlank ? 1 : -1;
  const compared = compareValues(a, b);
  return (direction === "asc" ? compared : -compared) || left.rowIndex - right.rowIndex;
}

function isBlankViewCell(cell: TableViewCellValue): boolean {
  return cell.value === null || cell.display.trim() === "";
}

function compareValues(left: TableViewCellValue, right: TableViewCellValue): number {
  const typeOrder = valueRank(left.value) - valueRank(right.value);
  if (typeOrder !== 0) return typeOrder;
  if (typeof left.value === "number" && typeof right.value === "number") return left.value - right.value;
  if (typeof left.value === "boolean" && typeof right.value === "boolean") return Number(left.value) - Number(right.value);
  return viewCollator.compare(left.display, right.display);
}

function valueRank(value: TableViewCellValue["value"]): number {
  return typeof value === "number" ? 0 : typeof value === "boolean" ? 1 : 2;
}

function normalizeViewText(value: string): string {
  return value.toLowerCase();
}

// A wildcard consumes literal text, never a line break. Match segments without
// regular-expression backtracking on user-supplied patterns.
function matchesWildcard(value: string, pattern: string): boolean {
  const lineBreak = /([\r\n\u2028\u2029])/u;
  const valueParts = value.split(lineBreak);
  const patternParts = pattern.split(lineBreak);
  return patternParts.length === valueParts.length && patternParts.every((part, index) => matchesWildcardPart(valueParts[index] ?? "", part));
}

function matchesWildcardPart(value: string, pattern: string): boolean {
  const parts = pattern.split("*");
  const prefix = parts[0] ?? "";
  if (parts.length === 1) return value === prefix;
  const suffix = parts.at(-1) ?? "";
  const end = value.length - suffix.length;
  if (!value.startsWith(prefix) || !value.endsWith(suffix) || prefix.length > end) return false;
  let offset = prefix.length;
  for (const part of parts.slice(1, -1)) {
    const found = value.indexOf(part, offset);
    if (found < 0 || found + part.length > end) return false;
    offset = found + part.length;
  }
  return true;
}
