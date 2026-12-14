// Differential oracle only. The runtime never imports this adapter.
import type { CalculationWorkbook } from "./calculation.js";
import { buildWorkbookRefIndex, translateFormulaForEngine } from "./formula.js";

export function referenceTranslations(workbook: CalculationWorkbook): Record<string,string> {
  const index = buildWorkbookRefIndex(workbook);
  const translations: Record<string,string> = {};
  for (const [si,sheet] of workbook.sheets.entries()) {
    for (const row of sheet.rows) {
      for (const cell of row.cells) {
        if (cell.kind === "formula" && cell.formula) {
          translations[`${si}:${cell.row}:${cell.col}`] = translateFormulaForEngine(cell.formula, sheet.name, index, workbook.diagnostics, cell.row, buildHeaderIndex(cell.formulaHeaders));
        }
      }
    }
  }
  return translations;
}

function buildHeaderIndex(headers: string[] | undefined): ReadonlyMap<string, number> | undefined {
  if (!headers) {
    return undefined;
  }
  const index = new Map<string, number>();
  for (const [column, header] of headers.entries()) {
    if (header.trim().length > 0) {
      index.set(header.toLowerCase(), column + 1);
    }
  }
  return index;
}

