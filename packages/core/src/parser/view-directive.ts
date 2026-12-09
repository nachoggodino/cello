import type { Diagnostic, SheetNode, SheetView, ViewColumnRule, WorkbookAst } from "../shared/types.js";
import { columnLetter, parseTrailingModifiers } from "../shared/utils.js";
import { parseViewFilter } from "../shared/table-view.js";
import { scanViewRuleSyntax } from "../shared/view-rule-syntax.js";
import type { CelloSourceLine, CelloSourceMapBuilder } from "./source-map.js";

interface ViewParseRuntime {
  workbook: WorkbookAst;
  currentSourceLine: CelloSourceLine | undefined;
  sourceMapBuilder: CelloSourceMapBuilder;
  pushDiagnostic: (diagnostic: Diagnostic) => void;
}

function warnView(runtime: ViewParseRuntime, sheet: SheetNode, line: number, message: string): void {
  runtime.pushDiagnostic({ level: "warning", severity: "warning", code: "invalid-view-directive", stage: "parse", category: "syntax", line, sheet: sheet.name, message });
}

export function tryHandleViewDirective(runtime: ViewParseRuntime, sheet: SheetNode, rawLine: string, trimmed: string, lineNumber: number): boolean {
  if (!/^@view(?:\s|$)/.test(trimmed)) return false;
  const markerStart = rawLine.indexOf("@view");
  const declaration = rawLine.slice(markerStart + "@view".length).trim();
  const firstPipe = declaration.indexOf("|");
  const rawName = firstPipe < 0 ? declaration : declaration.slice(0, firstPipe);
  const parsedName = parseTrailingModifiers(rawName);
  const name = parsedName.base.trim();
  if (!name || firstPipe < 0) {
    warnView(runtime, sheet, lineNumber, "@view requires a name and a pipe-separated rule row.");
    return true;
  }
  const columns = splitViewRuleCells(declaration.slice(firstPipe)).map((token, colIndex) => parseViewColumnRule(runtime, sheet, token, lineNumber, colIndex));
  const sortedColumns = columns.flatMap((rule, colIndex) => (rule.sort ? [colIndex] : []));
  for (const colIndex of sortedColumns.slice(1)) {
    warnView(runtime, sheet, lineNumber, `Only one @sort is allowed per @view; ignoring the sort in column ${columnLetter(colIndex + 1)}.`);
    delete columns[colIndex]?.sort;
  }
  const view: SheetView = {
    name,
    default: parsedName.modifiers.some((modifier) => modifier.key === "default" && modifier.value === undefined),
    columns
  };
  for (const modifier of parsedName.modifiers) {
    if (modifier.key !== "default" || modifier.value !== undefined) {
      warnView(runtime, sheet, lineNumber, `Unknown @view modifier: [${modifier.raw}].`);
    }
  }
  registerView(runtime, sheet, view, lineNumber);
  return true;
}

function registerView(runtime: ViewParseRuntime, sheet: SheetNode, view: SheetView, lineNumber: number): void {
  const { name, columns } = view;
  if (sheet.views.some((existing) => existing.name.toLowerCase() === name.toLowerCase())) {
    warnView(runtime, sheet, lineNumber, `Duplicate @view name: ${name}.`);
    runtime.sourceMapBuilder.touchSheet(runtime.workbook.sheets.indexOf(sheet), sheet.format, runtime.currentSourceLine);
  } else {
    if (view.default && sheet.views.some((existing) => existing.default)) {
      warnView(runtime, sheet, lineNumber, `Only one @view can be [default]; "${name}" will remain selectable.`);
      view.default = false;
    }
    sheet.views.push(view);
    runtime.sourceMapBuilder.addView(runtime.workbook.sheets.indexOf(sheet), sheet.format, runtime.currentSourceLine, name, columns.length);
  }
}

function splitViewRuleCells(source: string): string[] {
  const columns: string[] = [];
  let start = 1;
  for (const token of scanViewRuleSyntax(source)) {
    if (token[0] !== "|" || token.index === 0) continue;
    columns.push(source.slice(start, token.index));
    start = token.index + 1;
  }
  if (start < source.length) columns.push(source.slice(start));
  return columns;
}

function parseViewColumnRule(runtime: ViewParseRuntime, sheet: SheetNode, token: string, lineNumber: number, colIndex: number): ViewColumnRule {
  const markers = Array.from(scanViewRuleSyntax(token)).filter((match) => match[0] !== "|");
  const rule: { filter?: string; sort?: "asc" | "desc" } = {};
  const seen = new Set<string>();
  for (const [index, match] of markers.entries()) {
    const kind = match[1] !== undefined ? "where" : match[2]?.toLowerCase();
    const start = match.index + match[0].length;
    const end = markers[index + 1]?.index ?? token.length;
    const value = token.slice(start, end).trim();
    recordViewRuleUse(runtime, sheet, lineNumber, colIndex, seen, kind);
    if (kind === "where") {
      applyWhereRule(runtime, sheet, lineNumber, colIndex, rule, value, match[1]);
    } else {
      applySortRule(runtime, sheet, lineNumber, colIndex, rule, value);
    }
  }
  if (token.trim() && markers.length === 0) {
    warnView(runtime, sheet, lineNumber, `Unknown @view rule in column ${columnLetter(colIndex + 1)}: ${token.trim()}.`);
  }
  return rule;
}

function readQuotedFilter(literal: string, trailing: string): string | undefined {
  if (trailing) return undefined;
  try {
    const value: unknown = JSON.parse(literal);
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

function applyWhereRule(runtime: ViewParseRuntime, sheet: SheetNode, lineNumber: number, colIndex: number, rule: ViewColumnRule, value: string, literal?: string): void {
  const expression = literal === undefined ? value : readQuotedFilter(literal, value);
  if (expression && parseViewFilter(expression)) rule.filter = expression;
  else if (literal !== undefined || value) warnView(runtime, sheet, lineNumber, `Invalid @where expression in column ${columnLetter(colIndex + 1)}: ${literal ?? value}.`);
  else warnView(runtime, sheet, lineNumber, `@where in column ${columnLetter(colIndex + 1)} requires an expression.`);
}

function applySortRule(runtime: ViewParseRuntime, sheet: SheetNode, lineNumber: number, colIndex: number, rule: ViewColumnRule, value: string): void {
  if (value === "asc" || value === "desc") rule.sort = value;
  else warnView(runtime, sheet, lineNumber, `@sort in column ${columnLetter(colIndex + 1)} must be asc or desc.`);
}

function recordViewRuleUse(runtime: ViewParseRuntime, sheet: SheetNode, lineNumber: number, colIndex: number, seen: Set<string>, kind: string | undefined): void {
  if (!kind) return;
  if (seen.has(kind)) {
    warnView(runtime, sheet, lineNumber, `Only one @${kind} is allowed in column ${columnLetter(colIndex + 1)}; the last valid value wins.`);
  }
  seen.add(kind);
}
