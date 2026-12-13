import {
  CELLO_HEADING_STYLES,
  cleanInlineDisplayText,
  expandAliasModifiers,
  findLastModifier,
  fitCandidateValue,
  formatDisplayValue,
  getInlineTextStyle,
  getModifierStyle,
  getToneClasses,
  heightContentToCss,
  heightOuterToCss,
  isFitCandidateCell,
  resolveColumnModifiers,
  resolveRowLayout,
  widthOuterToCss,
  type Modifier,
  type ResolvedRowLayout,
  type ResolvedWidth
} from "../../core/src/internal.js";
import type { CellAddress, ComputedCellValue, EditorCell, EditorCellStyle, EditorRow, EditorSheet, EditorWorkbook, ModifierScope } from "./model.js";
import type { CellKind } from "../../core/src/internal.js";
import { createBlankCell, createBlankRow } from "./workbook.js";
import { columnLetter } from "../../core/src/shared/utils.js";
import { getCellSourceText, isMergeToken } from "./source.js";

export function getSelectedCell(workbook: { sheets: EditorSheet[] }, address: CellAddress): EditorCell {
  return getCellAt(workbook.sheets[address.sheetIndex], address.rowIndex, address.colIndex);
}

export function getCellAt(sheet: EditorSheet | undefined, rowIndex: number, colIndex: number): EditorCell {
  return sheet?.rows[rowIndex]?.cells[colIndex] ?? createBlankCell();
}

export function getDefaultCellAt(sheet: EditorSheet | undefined, colIndex: number): EditorCell {
  return sheet?.defaults[colIndex] ?? createBlankCell();
}

export function getRowAt(sheet: EditorSheet | undefined, rowIndex: number): EditorRow {
  return sheet?.rows[rowIndex] ?? createBlankRow(getVisibleColumnCount(sheet));
}

export function getColumnName(index: number): string {
  return columnLetter(index + 1);
}

export function getVisibleRowCount(sheet: EditorSheet | undefined): number {
  return sheet?.rows.length ?? 0;
}

export function getVisibleColumnCount(sheet: EditorSheet | undefined): number {
  return sheet ? sheet.rows.reduce((max, row) => Math.max(max, row.cells.length), sheet.defaults.length) : 0;
}

export function getCellStyle(sheet: EditorSheet | undefined, rowIndex: number, colIndex: number, workbook?: Pick<EditorWorkbook, "aliases">): EditorCellStyle {
  if (sheet && sheet.format.kind !== "cello" && sheet.format.kind !== "markdown") return {};
  const raw = getCellAt(sheet, rowIndex, colIndex).raw;
  return {
    ...getInlineTextStyle(raw),
    ...getModifierStyle(getEffectiveModifiers(sheet, rowIndex, colIndex, workbook))
  };
}

export function getVisualCellStyle(workbook: Pick<EditorWorkbook, "aliases"> | undefined, sheet: EditorSheet | undefined, rowIndex: number, colIndex: number): EditorCellStyle {
  return {
    ...getCellStyle(sheet, rowIndex, colIndex, workbook),
    ...getVisualColumnStyle(workbook, sheet, colIndex),
    ...getVisualRowStyle(workbook, sheet, rowIndex)
  };
}

export function getCellToneClass(sheet: EditorSheet | undefined, rowIndex: number, colIndex: number, workbook?: Pick<EditorWorkbook, "aliases">): string {
  return getToneClasses(getEffectiveModifiers(sheet, rowIndex, colIndex, workbook), "celloVisualTone").join(" ");
}

export function getVisualColumnStyle(workbook: Pick<EditorWorkbook, "aliases"> | undefined, sheet: EditorSheet | undefined, colIndex: number): EditorCellStyle {
  const width = getVisualColumnWidth(workbook, sheet, colIndex);
  const cssWidth = widthOuterToCss(width);
  return {
    width: cssWidth,
    minWidth: cssWidth,
    maxWidth: cssWidth
  };
}

export function getVisualColumnWidth(workbook: Pick<EditorWorkbook, "aliases"> | undefined, sheet: EditorSheet | undefined, colIndex: number): ResolvedWidth {
  return resolveColumnModifiers(workbook ?? {}, sheet?.layout ?? {}, getLayoutModifiers(sheet, colIndex));
}

export function getVisualRowStyle(workbook: Pick<EditorWorkbook, "aliases"> | undefined, sheet: EditorSheet | undefined, rowIndex: number): EditorCellStyle {
  const rowLayout = getResolvedVisualRowLayout(workbook, sheet, rowIndex);
  const contentHeight = heightContentToCss(rowLayout.height);
  const outerHeight = heightOuterToCss(rowLayout.height);
  if (!contentHeight || !outerHeight) {
    return {};
  }
  return {
    height: outerHeight,
    minHeight: outerHeight,
    maxHeight: outerHeight,
    overflow: "auto",
    ...(rowLayout.mode === "ellipsis" && rowLayout.height.kind === "lines" && rowLayout.height.value !== undefined
      ? { WebkitBoxOrient: "vertical" as const, WebkitLineClamp: rowLayout.height.value }
      : {})
  };
}

export function getVisualCellContentStyle(workbook: Pick<EditorWorkbook, "aliases"> | undefined, sheet: EditorSheet | undefined, rowIndex: number): EditorCellStyle {
  const rowLayout = getResolvedVisualRowLayout(workbook, sheet, rowIndex);
  if (rowLayout.mode === "wrap") {
    const wrapStyle: EditorCellStyle = {
      whiteSpace: "normal",
      overflowWrap: "anywhere"
    };
    return rowLayout.height.kind === "auto" ? wrapStyle : { ...wrapStyle, overflow: "auto" };
  }
  return {
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis"
  };
}

export function hasScopedModifier(sheet: EditorSheet | undefined, address: CellAddress, scope: ModifierScope, key: string): boolean {
  return getScopeModifiers(sheet, address, scope).some((modifier) => modifier.key === key);
}

export function getScopedColorValue(sheet: EditorSheet | undefined, address: CellAddress, scope: ModifierScope, key: "bg" | "color", fallback: string): string {
  return getScopeModifiers(sheet, address, scope).find((modifier) => modifier.key === key)?.value ?? fallback;
}

export function getScopedToneValue(sheet: EditorSheet | undefined, address: CellAddress, scope: ModifierScope): string | undefined {
  return getScopeModifiers(sheet, address, scope).find((modifier) => modifier.key === "tone")?.value;
}

export function getColumnWidthValue(sheet: EditorSheet | undefined, colIndex: number): string {
  const modifiers = getLayoutModifiers(sheet, colIndex);
  if (modifiers.some((modifier) => modifier.key === "fit")) return "fit";
  return findLastModifier(modifiers, "width")?.value ?? "";
}

export function isRowWrap(sheet: EditorSheet | undefined, rowIndex: number): boolean {
  return getResolvedVisualRowLayout(undefined, sheet, rowIndex).mode === "wrap";
}

export function getRowHeightValue(sheet: EditorSheet | undefined, rowIndex: number): string {
  return findLastModifier(sheet?.rows[rowIndex]?.modifiers ?? [], "height")?.value ?? "";
}

export function getCellHeadingPrefix(cell: EditorCell): string | undefined {
  return CELLO_HEADING_STYLES.find((heading) => cell.raw.startsWith(heading.prefix))?.prefix;
}

export function getInheritedModifierGroups(
  sheet: EditorSheet | undefined,
  rowIndex: number,
  colIndex: number
): Array<{ scope: "default" | "column" | "row"; modifiers: Modifier[] }> {
  const defaultCell = getDefaultCellAt(sheet, colIndex);
  const groups: Array<{ scope: "default" | "column" | "row"; modifiers: Modifier[] }> = [
    {
      scope: "default",
      modifiers:
        defaultCell.raw || defaultCell.modifiers.length > 0 ? [{ raw: `default:${getCellSourceText(defaultCell)}`, key: "default", value: getCellSourceText(defaultCell) }] : []
    },
    { scope: "column", modifiers: getColumnModifiers(sheet, rowIndex, colIndex).filter((modifier) => modifier.key !== "default") },
    { scope: "row", modifiers: sheet?.rows[rowIndex]?.modifiers ?? [] }
  ];
  return groups.filter((group) => group.modifiers.length > 0);
}

export interface VisualCellSpan {
  hidden: boolean;
  colspan: number;
  rowspan: number;
}

export function getVisualCellSpan(sheet: EditorSheet | undefined, rowIndex: number, colIndex: number): VisualCellSpan {
  if (sheet?.format.kind !== "cello") return { hidden: false, colspan: 1, rowspan: 1 };
  if (isMergeToken(getCellAt(sheet, rowIndex, colIndex).raw)) return { hidden: true, colspan: 1, rowspan: 1 };
  const colspan = getHorizontalSpan(sheet, rowIndex, colIndex);
  const rowspan = getVerticalSpan(sheet, rowIndex, colIndex, colspan);
  return { hidden: false, colspan, rowspan };
}

export function getCellFormattedDisplayText(
  sheet: EditorSheet | undefined,
  rowIndex: number,
  colIndex: number,
  computed?: ComputedCellValue,
  workbook?: Pick<EditorWorkbook, "aliases">
): string {
  const cell = getCellAt(sheet, rowIndex, colIndex);
  if (cell.literalValue !== undefined && sheet?.format.kind !== "markdown") return String(cell.literalValue ?? "");
  if (isMergeToken(cell.raw)) {
    return "";
  }
  const displayValue = getRawDisplayValue(cell, computed);
  const formatted = formatDisplayValue(displayValue, getEffectiveModifiers(sheet, rowIndex, colIndex, workbook));
  return cleanInlineDisplayText(cell.raw, formatted);
}

export function getCellFitMeasureText(
  sheet: EditorSheet | undefined,
  rowIndex: number,
  colIndex: number,
  computed?: ComputedCellValue,
  workbook?: Pick<EditorWorkbook, "aliases">
): string | undefined {
  const cell = getCellAt(sheet, rowIndex, colIndex);
  if (cell.literalValue !== undefined) return cell.raw;
  const span = getVisualCellSpan(sheet, rowIndex, colIndex);
  const kind: CellKind = cell.raw.startsWith("=") ? "formula" : "value";
  if (span.hidden || !isFitCandidateCell({ kind, colspan: span.colspan, rowspan: span.rowspan })) {
    return undefined;
  }
  const candidate = {
    raw: cell.raw,
    kind,
    modifiers: cell.modifiers,
    value: cell.raw,
    ...(computed === undefined ? {} : { computed })
  };
  const value = fitCandidateValue(candidate, getEffectiveModifiers(sheet, rowIndex, colIndex, workbook));
  return value === undefined ? undefined : cleanInlineDisplayText(cell.raw, value);
}

function getEffectiveModifiers(sheet: EditorSheet | undefined, rowIndex: number, colIndex: number, workbook?: Pick<EditorWorkbook, "aliases">): Modifier[] {
  const columnModifiers = getColumnModifiers(sheet, rowIndex, colIndex);
  const rowModifiers = sheet?.rows[rowIndex]?.modifiers ?? [];
  const cellModifiers = sheet?.rows[rowIndex]?.cells[colIndex]?.modifiers ?? [];

  if (!columnModifiers.length && !rowModifiers.length && !cellModifiers.length) return [];
  return mergeModifiers(columnModifiers, rowModifiers, cellModifiers).flatMap((modifier) => expandAliasModifiers(workbook?.aliases, modifier));
}

function getScopeModifiers(sheet: EditorSheet | undefined, address: CellAddress, scope: ModifierScope): Modifier[] {
  if (scope === "cell") {
    return getCellAt(sheet, address.rowIndex, address.colIndex).modifiers;
  }
  if (scope === "row") {
    return sheet?.rows[address.rowIndex]?.modifiers ?? [];
  }
  return getColumnModifiers(sheet, address.rowIndex, address.colIndex);
}

// A section inherits its preceding header. Physical widths follow the parser's
// sheet.columns instead: each header replaces just the columns it declares.
const headersByRows = new WeakMap<EditorRow[], { sections: Array<EditorRow | undefined>; columns: number[] }>();

function getHeaders(rows: EditorRow[]) {
  const cached = headersByRows.get(rows);
  if (cached) return cached;
  const columns: number[] = [];
  let current: EditorRow | undefined;
  const sections = rows.map((row, index) => {
    if (row.kind === "header") {
      current = row;
      for (let col = 0; col < row.cells.length; col++) columns[col] = index;
    }
    return current;
  });
  const headers = { sections, columns };
  headersByRows.set(rows, headers);
  return headers;
}

export function getLayoutHeaderIndex(sheet: EditorSheet | undefined, colIndex: number): number | undefined {
  return sheet && getHeaders(sheet.rows).columns[colIndex];
}

function getLayoutModifiers(sheet: EditorSheet | undefined, colIndex: number): Modifier[] {
  const index = getLayoutHeaderIndex(sheet, colIndex);
  return index === undefined ? [] : (sheet?.rows[index]?.cells[colIndex]?.modifiers ?? []);
}

function getColumnModifiers(sheet: EditorSheet | undefined, rowIndex: number, colIndex: number): Modifier[] {
  if (!sheet) return [];
  const headers = getHeaders(sheet.rows).sections;
  return headers[Math.min(rowIndex, headers.length - 1)]?.cells[colIndex]?.modifiers ?? [];
}

function mergeModifiers(...groups: Modifier[][]): Modifier[] {
  const merged = new Map<string, Modifier>();
  for (const group of groups) {
    for (const modifier of group) {
      const token = modifier.key === "bg" || modifier.key === "color" ? modifier.key : modifier.raw;
      merged.set(token, modifier);
    }
  }
  return Array.from(merged.values());
}

function getRawDisplayValue(cell: EditorCell, computed?: ComputedCellValue): string | number | boolean | null {
  if (isMergeToken(cell.raw)) {
    return "";
  }
  if (cell.raw.startsWith("=")) {
    return computed === null || computed === undefined ? cell.raw : computed;
  }
  if (cell.raw.trim().length > 0) {
    const numericValue = Number(cell.raw.trim());
    if (!Number.isNaN(numericValue) && Number.isFinite(numericValue)) {
      return numericValue;
    }
  }
  return cell.raw;
}

function getResolvedVisualRowLayout(workbook: Pick<EditorWorkbook, "aliases"> | undefined, sheet: EditorSheet | undefined, rowIndex: number): ResolvedRowLayout {
  return resolveRowLayout(workbook ?? {}, { layout: sheet?.layout ?? {} }, sheet?.rows[rowIndex]?.modifiers ?? []);
}

function getHorizontalSpan(sheet: EditorSheet | undefined, rowIndex: number, colIndex: number): number {
  let span = 1;
  for (let nextCol = colIndex + 1; getCellAt(sheet, rowIndex, nextCol).raw === "<"; nextCol += 1) {
    span += 1;
  }
  return span;
}

function getVerticalSpan(sheet: EditorSheet | undefined, rowIndex: number, colIndex: number, colspan: number): number {
  let span = 1;
  for (let nextRow = rowIndex + 1; rowHasVerticalMerge(sheet, nextRow, colIndex, colspan); nextRow += 1) {
    span += 1;
  }
  return span;
}

function rowHasVerticalMerge(sheet: EditorSheet | undefined, rowIndex: number, colIndex: number, colspan: number): boolean {
  for (let offset = 0; offset < colspan; offset += 1) {
    const raw = getCellAt(sheet, rowIndex, colIndex + offset).raw;
    if (raw !== "^" && !(offset > 0 && raw === "<")) {
      return false;
    }
  }
  return true;
}
