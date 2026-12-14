import { projectTableView, viewCell } from "../shared/table-view-engine.js";
import type { TableViewCellValue, TableViewProjection, TableViewRow } from "../shared/table-view-engine.js";
import type { ViewColumnRule } from "../shared/types.js";

/** Keeps original row coordinates for both standalone and host-controlled HTML views. */
export function readTableViewRows(tbody: HTMLTableSectionElement) {
  const elements = Array.from(tbody.rows).sort((a, b) => sourceRowNumber(a) - sourceRowNumber(b));
  // Native hosted previews already own the semantic rows in Rust. Read DOM
  // cell values only when the standalone or unsupported fallback needs them.
  let rows: TableViewRow[] | undefined;
  const readRows = () => rows ??= elements.map((row, rowIndex) => {
    const header = row.cells[1]?.tagName === "TH";
    return { rowIndex, header, cells: header ? [] : readViewCells(row) };
  });
  return {
    total: elements.filter((row) => row.cells[1]?.tagName !== "TH").length,
    project: (rules: readonly ViewColumnRule[]) => projectTableView(readRows(), rules),
    apply: (projection: TableViewProjection) => {
      applyTableProjection(tbody, elements, projection);
    }
  };
}

function sourceRowNumber(row: HTMLTableRowElement): number {
  return Number(row.cells[0]?.textContent);
}

function applyTableProjection(tbody: HTMLTableSectionElement, elements: HTMLTableRowElement[], projection: TableViewProjection): void {
  const visible = new Set(projection.visibleRowIndices);
  const fragment = tbody.ownerDocument.createDocumentFragment();
  for (const index of projection.visibleRowIndices) {
    const row = elements[index];
    if (!row) continue;
    row.hidden = false;
    fragment.append(row);
  }
  for (const [index, row] of elements.entries()) {
    if (visible.has(index)) continue;
    row.hidden = true;
    fragment.append(row);
  }
  tbody.append(fragment);
}

function readViewCells(row: HTMLTableRowElement): TableViewCellValue[] {
  const cells: TableViewCellValue[] = [];
  const [types = "", ...numbers] = (row.dataset.v ?? "").split(" ");
  let column = 0;
  let numberIndex = 0;
  for (const [index, cell] of Array.from(row.cells).slice(1).entries()) {
    const display = cell.textContent;
    const type = types[index];
    const value = type === "v" ? Number(numbers[numberIndex++]) : readViewValue(type, display);
    cells[column] = viewCell(value, display);
    column += cell.colSpan;
  }
  return cells;
}

function readViewValue(type: string | undefined, display: string): string | number | boolean | null {
  if (type === "n") return Number(display);
  if (type === "0") return null;
  if (type === "t" || type === "f") return type === "t";
  return display;
}
