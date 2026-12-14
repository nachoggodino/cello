import { diagnosticSeverity } from "../shared/types.js";
import type { DiagnosticCategory, DiagnosticCode, DiagnosticLevel, EvaluateOptions } from "../shared/types.js";
import type { CalculationCell, CalculationSheet, CalculationWorkbook } from "./calculation.js";
import { buildWorkbookRefIndex, translateFormulaForEngine } from "./formula.js";

interface HyperFormulaEngine {
  destroy(): void;
  getSheetId(sheetName: string): number | null | undefined;
  getCellValue(address: { sheet: number; row: number; col: number }): unknown;
}

interface HyperFormulaCtor {
  buildFromSheets(sheetsData: Record<string, Array<Array<string | number | boolean | null>>>, config: { licenseKey: string }): HyperFormulaEngine;
}

function pushEvaluationDiagnostic(workbook: CalculationWorkbook, severity: DiagnosticLevel, code: DiagnosticCode, category: DiagnosticCategory, message: string): void {
  workbook.diagnostics.push({ ...diagnosticSeverity(severity), code, stage: "evaluate", category, message });
}

let hyperFormulaCtor: HyperFormulaCtor | null = null;

export async function evaluateFormulaCells<T extends CalculationWorkbook>(output: T, options: EvaluateOptions): Promise<T> {
  if (!(await loadHyperFormula(output))) {
    return output;
  }
  const ctor = hyperFormulaCtor;
  if (!ctor) {
    pushEvaluationDiagnostic(output, "error", "formula-engine-initialization-error", "runtime", "HyperFormula failed to initialize.");
    return output;
  }

  try {
    const refIndex = buildWorkbookRefIndex(output);
    const sheetsData = buildSheetsData(output, refIndex);
    const hf = ctor.buildFromSheets(sheetsData, { licenseKey: "gpl-v3" });
    try {
      applyComputedValues(output, hf);
    } finally {
      hf.destroy();
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    pushEvaluationDiagnostic(output, "error", "formula-evaluation-error", "runtime", `Formula evaluation failed: ${message}`);
    if (options.strict) {
      throw err;
    }
  }

  return output;
}

async function loadHyperFormula(output: CalculationWorkbook): Promise<boolean> {
  try {
    if (!hyperFormulaCtor) {
      const module = await import("hyperformula");
      const maybeCtor = (module as { HyperFormula?: unknown }).HyperFormula;
      if (!isHyperFormulaCtor(maybeCtor)) {
        throw new Error("Invalid HyperFormula module export.");
      }
      hyperFormulaCtor = maybeCtor;
    }
    return true;
  } catch {
    pushEvaluationDiagnostic(output, "warning", "formula-engine-unavailable", "runtime", "HyperFormula is not available. Formula cells were not evaluated.");
    return false;
  }
}

function isHyperFormulaCtor(value: unknown): value is HyperFormulaCtor {
  return (
    (typeof value === "object" || typeof value === "function") &&
    value !== null &&
    "buildFromSheets" in value &&
    typeof (value as { buildFromSheets?: unknown }).buildFromSheets === "function"
  );
}

function buildSheetsData(workbook: CalculationWorkbook, refIndex: ReturnType<typeof buildWorkbookRefIndex>): Record<string, Array<Array<string | number | boolean | null>>> {
  return Object.fromEntries(workbook.sheets.map((sheet) => [sheet.name, buildSheetMatrix(sheet, workbook, refIndex)]));
}

function buildSheetMatrix(
  sheet: CalculationSheet,
  workbook: CalculationWorkbook,
  refIndex: ReturnType<typeof buildWorkbookRefIndex>
): Array<Array<string | number | boolean | null>> {
  const matrix = createEmptyMatrix(sheet.rows.length, sheet.columns.length);

  for (const row of sheet.rows) {
    const matrixRow = matrix[row.index - 1];
    if (!matrixRow) {
      continue;
    }
    for (const cell of row.cells) {
      if (cell.kind === "merge-left" || cell.kind === "merge-up") {
        continue;
      }
      matrixRow[cell.col - 1] = toHyperFormulaValue(cell, sheet.name, refIndex, workbook);
    }
  }

  return matrix;
}

function createEmptyMatrix(rowCount: number, colCount: number): Array<Array<string | number | boolean | null>> {
  return Array.from({ length: rowCount }, () => Array.from({ length: colCount }, () => null));
}

function applyComputedValues(workbook: CalculationWorkbook, hf: HyperFormulaEngine): void {
  for (const sheet of workbook.sheets) {
    const sheetId = hf.getSheetId(sheet.name);
    if (sheetId === undefined || sheetId === null) {
      continue;
    }
    for (const row of sheet.rows) {
      for (const cell of row.cells) {
        if (cell.kind !== "formula") {
          continue;
        }
        const evaluated = hf.getCellValue({ sheet: sheetId, row: row.index - 1, col: cell.col - 1 });
        recordFormulaError(workbook, sheet.name, row.sourceLine, cell, evaluated);
        cell.computed = normalizeValue(evaluated, cell.formula);
      }
    }
  }
}

function toHyperFormulaValue(cell: CalculationCell, sheetName: string, refIndex: ReturnType<typeof buildWorkbookRefIndex>, output: CalculationWorkbook): string | number | boolean | null {
  if (cell.kind === "formula" && cell.formula) {
    return translateFormulaForEngine(cell.formula, sheetName, refIndex, output.diagnostics, cell.row, buildHeaderIndex(cell.formulaHeaders));
  }
  // HyperFormula otherwise parses text again, including leading "=" and numeric identifiers.
  return cell.inferredType === "text" && typeof cell.value === "string" ? "'" + cell.value : cell.value;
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

function normalizeValue(value: unknown, formula?: string): string | number | boolean | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (isDetailedCellError(value)) {
    if (isFormulaParseError(value) && formula) {
      return formula;
    }
    return value.value;
  }
  return stringifyUnknownValue(value);
}

function recordFormulaError(workbook: CalculationWorkbook, sheet: string, line: number, cell: CalculationCell, value: unknown): void {
  if (!isDetailedCellError(value)) {
    return;
  }
  const syntaxError = isFormulaParseError(value);
  const referenceError = value.type === "NAME" || value.type === "REF" || value.value === "#NAME?" || value.value === "#REF!";
  const code = syntaxError ? "formula-syntax-error" : referenceError ? "formula-reference-error" : "formula-runtime-error";
  const category = syntaxError ? "syntax" : referenceError ? "reference" : "runtime";
  workbook.diagnostics.push({
    ...diagnosticSeverity("error"),
    code,
    stage: "evaluate",
    category,
    sheet,
    primary: { line, sheet },
    context: { row: cell.row, column: cell.col },
    line,
    message: `Formula ${category} error at row ${cell.row}, column ${cell.col}: ${value.value}`
  });
}

function isDetailedCellError(value: unknown): value is { value: string; type?: string; message?: string } {
  return typeof value === "object" && value !== null && "value" in value && typeof (value as { value?: unknown }).value === "string";
}

function isFormulaParseError(value: { type?: string; message?: string }): boolean {
  return value.type === "ERROR" && typeof value.message === "string" && value.message.includes("Parsing error");
}

function stringifyUnknownValue(value: unknown): string {
  return Object.prototype.toString.call(value);
}
