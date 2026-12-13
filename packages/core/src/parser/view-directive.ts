import { diagnosticSeverity } from "../shared/types.js";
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

type Warn = (message: string) => void;

export function tryHandleViewDirective(runtime: ViewParseRuntime, sheet: SheetNode, rawLine: string, trimmed: string, lineNumber: number): boolean {
  if (!/^@view(?:\s|$)/.test(trimmed)) return false;
  const warn: Warn = (message) => {
    runtime.pushDiagnostic({
      ...diagnosticSeverity("warning"),
      code: "invalid-view-directive",
      stage: "parse",
      category: "syntax",
      line: lineNumber,
      sheet: sheet.name,
      message
    });
  };
  const prefixEnd = rawLine.indexOf("@view") + "@view".length;
  const firstPipe = rawLine.indexOf("|", prefixEnd);
  const rawName = rawLine.slice(prefixEnd, firstPipe < 0 ? undefined : firstPipe);
  const parsedName = parseTrailingModifiers(rawName);
  const name = parsedName.base.trim();
  if (!name || firstPipe < 0) {
    warn("@view requires a name and a pipe-separated rule row.");
    return true;
  }
  const { columns, pipes } = readViewRules(rawLine, firstPipe, warn);
  const view: SheetView = { name, default: false, columns };
  for (const modifier of parsedName.modifiers) {
    if (modifier.key === "default" && modifier.value === undefined) view.default = true;
    else warn(`Unknown @view modifier: [${modifier.raw}].`);
  }
  const nameOffset = prefixEnd + rawName.length - rawName.trimStart().length;
  registerView(runtime, sheet, view, nameOffset, pipes, warn);
  return true;
}

function registerView(runtime: ViewParseRuntime, sheet: SheetNode, view: SheetView, nameOffset: number, pipes: number[], warn: Warn): void {
  const { name, columns } = view;
  const sheetIndex = runtime.workbook.sheets.indexOf(sheet);
  const { currentSourceLine: line, sourceMapBuilder: map } = runtime;
  if (sheet.views.some((existing) => existing.name.toLowerCase() === name.toLowerCase())) {
    warn(`Duplicate @view name: ${name}.`);
    map.touchSheet(sheetIndex, sheet.format, line);
    return;
  }
  if (view.default && sheet.views.some((existing) => existing.default)) {
    warn(`Only one @view can be [default]; "${name}" will remain selectable.`);
    view.default = false;
  }
  sheet.views.push(view);
  map.addView(sheetIndex, sheet.format, line, name, nameOffset, columns.length, pipes);
}

function readViewRules(rawLine: string, firstPipe: number, warn: Warn): { columns: ViewColumnRule[]; pipes: number[] } {
  const source = rawLine.trimEnd().slice(firstPipe);
  const columns: ViewColumnRule[] = [];
  const pipes = [firstPipe];
  let sorted = false;
  let start = 1;
  let markers: RegExpExecArray[] = [];
  for (const token of scanViewRuleSyntax(source)) {
    if (token.index === 0) continue;
    if (token[0] !== "|") {
      markers.push(token);
      continue;
    }
    readColumn(token.index);
    pipes.push(firstPipe + token.index);
    start = token.index + 1;
    markers = [];
  }
  if (start < source.length) readColumn(source.length);
  return { columns, pipes };

  function readColumn(end: number): void {
    const column = columnLetter(columns.length + 1);
    const rule = parseViewColumnRule(source, start, end, markers, column, warn);
    if (rule.sort && sorted) {
      warn(`Only one @sort is allowed per @view; ignoring the sort in column ${column}.`);
      delete rule.sort;
    } else if (rule.sort) sorted = true;
    columns.push(rule);
  }
}

function parseViewColumnRule(source: string, start: number, end: number, markers: RegExpExecArray[], column: string, warn: Warn): ViewColumnRule {
  const rule: ViewColumnRule = {};
  const seen = new Set<string>();
  for (const [index, marker] of markers.entries()) {
    const kind = marker[2]?.toLowerCase() === "sort" ? "sort" : "where";
    const value = source.slice(marker.index + marker[0].length, markers[index + 1]?.index ?? end).trim();
    if (seen.has(kind)) warn(`Only one @${kind} is allowed in column ${column}; the last valid value wins.`);
    seen.add(kind);
    if (kind === "where") applyWhereRule(rule, value, marker[1], column, warn);
    else applySortRule(rule, value, column, warn);
  }
  if (markers.length === 0) {
    const token = source.slice(start, end).trim();
    if (token) warn(`Unknown @view rule in column ${column}: ${token}.`);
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

function applyWhereRule(rule: ViewColumnRule, value: string, literal: string | undefined, column: string, warn: Warn): void {
  const expression = literal === undefined ? value : readQuotedFilter(literal, value);
  if (expression && parseViewFilter(expression)) rule.filter = expression;
  else if (literal !== undefined || value) warn(`Invalid @where expression in column ${column}: ${literal ?? value}.`);
  else warn(`@where in column ${column} requires an expression.`);
}

function applySortRule(rule: ViewColumnRule, value: string, column: string, warn: Warn): void {
  if (value === "asc" || value === "desc") rule.sort = value;
  else warn(`@sort in column ${column} must be asc or desc.`);
}
