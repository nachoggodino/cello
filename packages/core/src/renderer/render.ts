import { evaluate, evaluateOwned } from "../evaluator/evaluate.js";
import { resolveWorkbookIdentity } from "../shared/identity.js";
import { parse } from "../parser/parse.js";
import { CELLO_HEADING_STYLES, CELLO_INLINE_STYLES, formatDisplayValue } from "../shared/display.js";
import {
  DEFAULT_COLUMN_WIDTH,
  expandAliasModifiers,
  fitCandidateValue,
  isFitCandidateCell,
  resolveColumnWidth,
  resolveRowLayout,
  widthOuterToCss
} from "../shared/layout.js";
import { getModifierStyleRules, getRowLayoutClasses, getRowLayoutStyleRules, getToneClasses } from "../shared/presentation.js";
import type { ResolvedRowLayout, ResolvedWidth } from "../shared/layout.js";
import type { CellNode, Modifier, RenderOptions, RowNode, SheetNode, WorkbookAst } from "../shared/types.js";
import { findDefaultView, hasVerticalMerges } from "../shared/table-view.js";
import { columnLetter, escapeHtml, workbookHasFormulas } from "../shared/utils.js";

import { wrapWorkbookHtml } from "./shell.js";
export { wrapWorkbookHtml } from "./shell.js";

const RENDER_ROW_INDEX_WIDTH_PX = 36;

type RenderWorkbook = Omit<WorkbookAst, "sheets"> & {
  sheets: Array<Omit<SheetNode, "views"> & Partial<Pick<SheetNode, "views">>>;
};

/** Renders Cello source or a workbook AST as a safe HTML document or fragment. */
export async function render(input: string | RenderWorkbook, options: RenderOptions = {}): Promise<string> {
  return (await renderWorkbookHtml(input, options, true)).html;
}

/** The iframe host can bind interactive controls without embedding a script. */
export type RenderBodyBackend = (workbook: WorkbookAst, interactive: boolean, hosted: boolean) => string | undefined;
export async function renderWorkbookHtml(input: string | RenderWorkbook, options: RenderOptions, embedScript: boolean, bodyBackend?: RenderBodyBackend) {
  const parseOptions = getRenderParseOptions(options);
  const parsed = typeof input === "string" ? parse(input, parseOptions) : normalizeRenderWorkbook(input);
  return renderPreparedWorkbookHtml(parsed, options, embedScript, bodyBackend, typeof input === "string");
}

/** The transient Rust AST belongs exclusively to this render. */
export function renderOwnedWorkbookHtml(workbook: WorkbookAst, options: RenderOptions, embedScript: boolean, bodyBackend?: RenderBodyBackend) {
  return renderPreparedWorkbookHtml(workbook, options, embedScript, bodyBackend, true);
}

async function renderPreparedWorkbookHtml(parsed: WorkbookAst, options: RenderOptions, embedScript: boolean, bodyBackend: RenderBodyBackend | undefined, owned: boolean) {
  const parseOptions = getRenderParseOptions(options);
  const shouldEvaluate = options.evaluate !== false && workbookHasFormulas(parsed);
  const evaluated = shouldEvaluate ? await (owned ? evaluateOwned : evaluate)(parsed, parseOptions) : parsed;
  const identity = resolveWorkbookIdentity(evaluated);
  if (identity.ambiguous) {
    throw new Error("Cannot render a workbook with ambiguous sheet or alias identities.");
  }
  const interactive = options.interactive !== false;
  const hosted = interactive && !embedScript;
  const workbookHtml = bodyBackend?.(evaluated, interactive, hosted) ?? renderWorkbook(evaluated, { interactive, hosted });
  const html = await wrapWorkbookHtml(workbookHtml, options, embedScript);
  return { html, diagnostics: evaluated.diagnostics.filter((diagnostic) => diagnostic.stage === "evaluate") };
}

function getRenderParseOptions(options: RenderOptions) {
  return {
    ...(options.strict === undefined ? {} : { strict: options.strict }),
    ...(options.baseDir === undefined ? {} : { baseDir: options.baseDir }),
    ...(options.readExternalSource === undefined ? {} : { readExternalSource: options.readExternalSource })
  };
}

function normalizeRenderWorkbook(workbook: RenderWorkbook): WorkbookAst {
  return {
    ...workbook,
    sheets: workbook.sheets.map((sheet) => ({ ...sheet, views: sheet.views ?? [] }))
  };
}

interface WorkbookControls {
  interactive: boolean;
  hosted: boolean;
}

function renderWorkbook(workbook: WorkbookAst, controls: WorkbookControls): string {
  const tabs = controls.hosted ? "" : `<div class="cello-tabs">${renderTabs(workbook)}</div>`;
  return `<div class="cello-workbook"${controls.hosted ? " data-cello-host-views" : ""}>
    ${tabs}
    ${renderSheets(workbook, controls)}
  </div>`;
}

function renderTabs(workbook: WorkbookAst): string {
  return workbook.sheets
    .map((sheet, idx) => `<button class="cello-tab ${idx === 0 ? "active" : ""}" data-sheet="${escapeHtml(sheet.name)}">${escapeHtml(sheet.name)}</button>`)
    .join("");
}

function renderSheets(workbook: WorkbookAst, { interactive, hosted }: WorkbookControls): string {
  return workbook.sheets
    .map((sheet, idx) => {
      const columnCount = getSheetColumnCount(sheet);
      const canFilter = interactive && !hasVerticalMerges(sheet);
      const viewAttrs = hosted && sheet.views.length ? ` data-views="${escapeHtml(JSON.stringify(sheet.views))}"` : "";
      const toolbar = interactive && !hosted ? renderViewBar(sheet, !canFilter) : "";
      return `<section class="cello-sheet ${idx === 0 ? "active" : ""}" data-sheet="${escapeHtml(sheet.name)}"${viewAttrs}>${toolbar}<table>${renderColGroup(workbook, sheet, columnCount)}${renderTableHead(workbook, sheet, columnCount, canFilter && !hosted)}<tbody>${sheet.rows
        .map((row) => renderRow(row, sheet, workbook, canFilter))
        .join("")}</tbody></table></section>`;
    })
    .join("");
}

function renderColGroup(workbook: WorkbookAst, sheet: SheetNode, columnCount: number): string {
  const cols = Array.from({ length: columnCount }, (_, idx) => {
    const width = resolveColumnWidth(workbook, sheet, idx);
    return `<col${width.kind === "fit" ? "" : ` style="${columnWidthToCss(width)}"`}>`;
  }).join("");
  return `<colgroup><col style="width:${RENDER_ROW_INDEX_WIDTH_PX}px">${cols}</colgroup>`;
}

function renderTableHead(workbook: WorkbookAst, sheet: SheetNode, columnCount: number, interactive: boolean): string {
  const columns = Array.from({ length: columnCount }, (_, idx) => `<th class="cello-column-index">${interactive ? renderColumnFilter(idx) : columnLetter(idx + 1)}</th>`).join("");
  return `<thead><tr><th class="cello-corner-index"></th>${columns}</tr>${renderFitMeasureRows(workbook, sheet, columnCount)}</thead>`;
}

function renderFitMeasureRows(workbook: WorkbookAst, sheet: SheetNode, columnCount: number): string {
  const columns = Array.from({ length: columnCount }, (_, colIndex) => ({
    fit: resolveColumnWidth(workbook, sheet, colIndex).kind === "fit",
    candidates: [] as FitMeasureCell[]
  }));

  if (!columns.some((column) => column.fit)) return "";
  for (const row of sheet.rows) {
    for (const cell of row.cells) {
      const colIndex = cell.col - 1;
      const column = columns[colIndex];
      if (!column?.fit || !isFitCandidateCell(cell)) {
        continue;
      }
      const modifiers = collectModifiers(cell, row, sheet, workbook);
      const value = fitCandidateValue(cell, modifiers);
      if (value === undefined) {
        continue;
      }
      column.candidates.push({ value, modifiers });
    }
  }

  const rowCount = columns.reduce((count, column) => Math.max(count, column.candidates.length), 0);
  if (rowCount === 0) {
    return "";
  }

  return Array.from({ length: rowCount }, (_, rowIndex) => {
    const cells = columns.map((column) => renderFitMeasureCell(column.candidates[rowIndex])).join("");
    return `<tr class="cello-fit-measure-row"><th></th>${cells}</tr>`;
  }).join("");
}

interface FitMeasureCell {
  value: string;
  modifiers: Modifier[];
}

function renderRow(row: RowNode, sheet: SheetNode, workbook: WorkbookAst, canFilter: boolean): string {
  const header = row.kind === "header";
  const rowLayout = resolveRowLayout(workbook, sheet, row.modifiers);
  const types: string[] = [];
  const originalNumbers: number[] = [];
  const cells = row.cells
    .filter(isRenderableCell)
    .map((cell) => {
      const modifiers = collectModifiers(cell, row, sheet, workbook);
      const value = renderCellValue(cell);
      const display = formatDisplayValue(value, modifiers);
      if (canFilter && !header) types.push(encodeViewType(value, display, originalNumbers));
      return renderCell(cell, header, modifiers, rowLayout, sheet.format.kind === "cello" || sheet.format.kind === "markdown" ? formatInline(display) : escapeHtml(display));
    })
    .join("");
  const typed = types.some((type) => type !== ".") ? ` data-v="${[types.join(""), ...originalNumbers].join(" ")}"` : "";
  return `<tr${typed}><th class="cello-row-index" scope="row">${row.index}</th>${cells}</tr>`;
}

function encodeViewType(value: string | number | boolean | null, display: string, originalNumbers: number[]): string {
  if (typeof value === "number") {
    if (value === Number(display)) return "n";
    originalNumbers.push(value);
    return "v";
  }
  if (value === null) return "0";
  if (typeof value === "boolean") return value ? "t" : "f";
  return ".";
}

function renderViewBar(sheet: SheetNode, disabled: boolean): string {
  const defaultView = findDefaultView(sheet.views);
  const options = [
    `<option value="">All rows</option>`,
    ...sheet.views.map(
      (view) =>
        `<option value="${escapeHtml(view.name)}" data-rules="${escapeHtml(JSON.stringify(view.columns))}"${view === defaultView ? " selected" : ""}>${escapeHtml(view.name)}</option>`
    )
  ].join("");
  const warning = disabled ? `<span class="cello-view-warning">Filters unavailable: vertical merges</span>` : "";
  return `<div class="cello-viewbar"><button type="button" class="cello-view-button${defaultView && !disabled ? " active" : ""}" aria-pressed="${Boolean(defaultView && !disabled)}"${disabled ? " disabled" : ""}>Filter &amp; sort</button>${sheet.views.length ? `<select class="cello-view-select" aria-label="Saved view"${disabled ? " disabled" : ""}>${options}</select>` : ""}${warning}<span class="cello-view-count"></span></div>${disabled ? "" : renderFilterPopover()}`;
}

function renderColumnFilter(colIndex: number): string {
  const label = columnLetter(colIndex + 1);
  return `<span class="cello-column-index-inner"><span>${label}</span><button type="button" class="cello-column-filter" data-col="${colIndex}" data-label="${label}" aria-label="Set filter and sort for column ${label}" aria-expanded="false" aria-haspopup="dialog"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3h12l-4.7 5.3v3.8l-2.6 1.3V8.3L2 3z"/></svg></button></span>`;
}

function renderFilterPopover(): string {
  return `<div class="cello-filter-popover" role="dialog" aria-label="Filter and sort column" hidden><label><span class="cello-filter-label">Filter</span><input type="text" placeholder="Contains, *wildcard*, >100"></label><span class="cello-filter-error" role="status" hidden>Enter a number after a comparison operator.</span><span class="cello-filter-actions" role="group" aria-label="Sort direction"><button type="button" data-sort="">No sort</button><button type="button" data-sort="asc">A–Z</button><button type="button" data-sort="desc">Z–A</button></span></div>`;
}

function renderCell(cell: CellNode, header: boolean, modifiers: Modifier[], rowLayout: ResolvedRowLayout, contentHtml: string): string {
  const tag = header ? "th" : "td";
  const attrs = buildCellAttributes(cell, modifiers, rowLayout);
  return `<${tag} ${attrs}><span class="cello-cell-content">${contentHtml}</span></${tag}>`;
}

function renderFitMeasureCell(candidate: FitMeasureCell | undefined): string {
  if (!candidate) {
    return "<th></th>";
  }
  const className = buildClassAttribute(candidate.modifiers, { mode: "ellipsis", height: { kind: "auto" } });
  const style = buildStyleAttribute(candidate.modifiers, { mode: "ellipsis", height: { kind: "auto" } });
  const attrs = [className, style].filter(Boolean).join(" ");
  return `<th${attrs ? ` ${attrs}` : ""}><span class="cello-cell-content">${formatInline(candidate.value)}</span></th>`;
}

function renderCellValue(cell: CellNode): string | number | boolean | null {
  if (cell.computed !== undefined) {
    return cell.computed;
  }
  if (cell.kind === "formula" && cell.formula) {
    return cell.formula;
  }
  return cell.value;
}

function collectModifiers(cell: CellNode, row: RowNode, sheet: SheetNode, workbook: WorkbookAst): Modifier[] {
  const columnModifiers = row.kind === "header" ? [] : (sheet.columns[cell.col - 1]?.modifiers ?? []);
  return [...columnModifiers, ...row.modifiers, ...cell.modifiers].flatMap((modifier) => expandAliasModifiers(workbook.aliases, modifier));
}

function buildCellAttributes(cell: CellNode, modifiers: Modifier[], rowLayout: ResolvedRowLayout): string {
  const className = buildClassAttribute(modifiers, rowLayout);
  const style = buildStyleAttribute(modifiers, rowLayout);

  return [cell.colspan > 1 ? `colspan="${cell.colspan}"` : "", cell.rowspan > 1 ? `rowspan="${cell.rowspan}"` : "", className, style].filter(Boolean).join(" ");
}

function formatInline(raw: string): string {
  for (const heading of CELLO_HEADING_STYLES) {
    if (raw.startsWith(heading.prefix)) {
      return `<span class="${heading.className}">${escapeHtml(raw.slice(heading.prefix.length))}</span>`;
    }
  }

  return CELLO_INLINE_STYLES.reduce((text, [pattern, replacement]) => text.replace(pattern, replacement), escapeHtml(raw));
}

function buildStyleAttribute(modifiers: Modifier[], rowLayout: ResolvedRowLayout): string {
  const style = [...getModifierStyleRules(modifiers), ...getRowLayoutStyleRules(rowLayout)].filter(Boolean).join(";");

  return style ? `style="${style}"` : "";
}

function buildClassAttribute(modifiers: Modifier[], rowLayout: ResolvedRowLayout): string {
  const classes = [...getRowLayoutClasses(rowLayout), ...getToneClasses(modifiers)];
  return classes.length > 0 ? `class="${classes.join(" ")}"` : "";
}

function isRenderableCell(cell: CellNode): boolean {
  return cell.kind !== "merge-left" && cell.kind !== "merge-up";
}

function getSheetColumnCount(sheet: SheetNode): number {
  let count = sheet.columns.length;
  for (const row of sheet.rows) {
    for (const cell of row.cells) {
      if (isRenderableCell(cell)) count = Math.max(count, cell.col + Math.max(cell.colspan, 1) - 1);
    }
  }
  return count;
}

function columnWidthToCss(width: ResolvedWidth): string {
  const resolved = width.kind === "fit" ? DEFAULT_COLUMN_WIDTH : width;
  return `width:${widthOuterToCss(resolved)}`;
}
