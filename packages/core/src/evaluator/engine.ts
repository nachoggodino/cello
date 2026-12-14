import { diagnosticSeverity } from "../shared/types.js";
import type { DiagnosticCategory, DiagnosticCode, DiagnosticLevel, EvaluateOptions } from "../shared/types.js";
import type { CalculationCell, CalculationDelta, CalculationInput, CalculationSheet, CalculationWorkbook } from "./calculation.js";
import { currentCalculationOwner, materializeCalculation } from "./calculation-owner.js";
import type { CalculationOwner } from "./calculation-owner.js";
import { buildWorkbookRefIndex, translateFormulaForEngine } from "./formula.js";

interface HyperFormulaEngine {
  destroy(): void;
  getSheetId(sheetName: string): number | null | undefined;
  getCellValue(address: { sheet: number; row: number; col: number }): unknown;
  batch?(callback: () => void): unknown;
  setCellContents?(address: { sheet: number; row: number; col: number }, values: Matrix): unknown;
}

type Scalar = string | number | boolean | null;
type Matrix = Scalar[][];
type Matrices = Record<string, Matrix>;
interface HyperFormulaCtor {
  buildFromSheets(sheetsData: Matrices, config: { licenseKey: string }): HyperFormulaEngine;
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

  const input = "ambiguous" in output ? output as unknown as CalculationInput : undefined;
  const owner = input && currentCalculationOwner(input);
  try {
    if (input?.delta) {
      if (owner && evaluateDelta(input, owner, input.delta)) return output;
      // A stale request or an unsupported incremental mutation is evaluated
      // against its own immutable canonical revision, never the active handle.
      const full = materializeCalculation(input);
      if (!full) throw new Error("Calculation delta has no canonical base.");
      Object.assign(input, full);
      delete input.delta;
    }
    const sheetsData = buildSheetsData(output, input?.translated);
    const hf = owner ? retainedEngine(owner, ctor, sheetsData) : ctor.buildFromSheets(sheetsData, { licenseKey: "gpl-v3" });
    try {
      if (owner) {
        const state = engines.get(owner)!;
        state.formulas = formulaProjection(output);
        state.translationDiagnostics = output.diagnostics.slice();
      }
      applyComputedValues(output, hf);
      if (owner) owner.evaluatedRevision = owner.revision;
    } finally {
      if (!owner) hf.destroy();
    }
  } catch (err) {
    owner?.release?.();
    const message = err instanceof Error ? err.message : String(err);
    pushEvaluationDiagnostic(output, "error", "formula-evaluation-error", "runtime", `Formula evaluation failed: ${message}`);
    if (options.strict) {
      throw err;
    }
  }

  return output;
}

interface RetainedEngine { hf: HyperFormulaEngine; matrices: Matrices; formulas: CalculationSheet[]; translationDiagnostics: CalculationWorkbook["diagnostics"] }
interface MatrixChange { sheet: number; row: number; col: number; value: Scalar }
const engines = new WeakMap<CalculationOwner, RetainedEngine>();

/** Shape and translated inputs, not Cello syntax, decide whether HF can reuse
 * its dependency graph. Structural changes and failed updates rebuild the
 * same evaluator. No-change revisions rebuild to preserve volatile formulas. */
function retainedEngine(owner: CalculationOwner, ctor: HyperFormulaCtor, matrices: Matrices): HyperFormulaEngine {
  const previous = engines.get(owner);
  if (previous?.hf.batch && previous.hf.setCellContents) {
    const changes = matrixChanges(previous, matrices);
    if (changes?.length) {
      try {
        previous.hf.batch(() => {
          for (const { sheet, row, col, value } of changes) previous.hf.setCellContents!({ sheet, row, col }, [[value]]);
        });
        previous.matrices = matrices;
        owner.updates++;
        owner.updatedCells += changes.length;
        return previous.hf;
      } catch {
        // Never keep a partially modified dependency graph.
        owner.release?.();
      }
    }
  }
  owner.release?.();
  const hf = ctor.buildFromSheets(matrices, { licenseKey: "gpl-v3" });
  engines.set(owner, { hf, matrices, formulas: [], translationDiagnostics: [] });
  owner.builds++;
  owner.release = () => {
    engines.delete(owner);
    owner.evaluatedRevision = -1;
    delete owner.release;
    hf.destroy();
  };
  return hf;
}

// Only formula addresses and diagnostics survive alongside the HF matrices.
// The Rust semantic model remains authoritative for every literal.
function formulaProjection(workbook: CalculationWorkbook): CalculationSheet[] {
  return workbook.sheets.map(sheet => ({
    name: sheet.name, columns: [],
    rows: sheet.rows.flatMap(row => {
      const cells = row.cells.filter(cell => cell.kind === "formula").map(cell => ({ ...cell }));
      return cells.length ? [{ ...row, cells }] : [];
    })
  }));
}

function evaluateDelta(input: CalculationInput, owner: CalculationOwner, delta: CalculationDelta): boolean {
  const state = engines.get(owner);
  if (!state?.hf.batch || !state.hf.setCellContents ||
      delta.base !== owner.evaluatedRevision || delta.revision !== owner.revision) return false;
  const names = state.formulas.map(sheet => sheet.name);
  const changes: MatrixChange[] = [];
  for (const { sheet, cell } of delta.cells) {
    const name = names[sheet];
    const row = cell.row - 1, col = cell.col - 1;
    const matrixRow = name === undefined ? undefined : state.matrices[name]?.[row];
    const id = name === undefined ? undefined : state.hf.getSheetId(name);
    if (id == null || !matrixRow || col < 0 || col >= matrixRow.length ||
        (cell.kind !== "value" && cell.kind !== "empty")) return false;
    const value = literalHyperFormulaValue(cell);
    if (matrixRow[col] !== value) changes.push({sheet: id, row, col, value});
  }
  if (!changes.length) return false;
  try {
    state.hf.batch(() => {
      for (const { sheet, row, col, value } of changes) state.hf.setCellContents!({sheet, row, col}, [[value]]);
    });
    for (const { sheet, cell } of delta.cells) state.matrices[names[sheet]!]![cell.row-1]![cell.col-1] = literalHyperFormulaValue(cell);
    input.sheets = formulaProjection({sheets: state.formulas, diagnostics: []});
    input.diagnostics = state.translationDiagnostics.slice();
    applyComputedValues(input, state.hf);
    owner.updates++;
    owner.updatedCells += changes.length;
    owner.evaluatedRevision = delta.revision;
    return true;
  } catch {
    owner.release?.();
    return false;
  }
}

function matrixChanges(previous: RetainedEngine, next: Matrices): MatrixChange[] | undefined {
  const names = Object.keys(next), oldNames = Object.keys(previous.matrices);
  if (names.length !== oldNames.length || names.some((name, i) => name !== oldNames[i])) return undefined;
  const changes: MatrixChange[] = [];
  for (const name of names) {
    const old = previous.matrices[name]!, matrix = next[name]!;
    const sheet = previous.hf.getSheetId(name);
    if (sheet == null || old.length !== matrix.length) return undefined;
    for (let row = 0; row < matrix.length; row++) {
      const before = old[row]!, after = matrix[row]!;
      if (before.length !== after.length) return undefined;
      for (let col = 0; col < after.length; col++) {
        if (before[col] !== after[col]) {
          changes.push({ sheet, row, col, value: after[col]! });
          // Large edits are cheaper to reconstruct than thousands of API calls.
          if (changes.length > 1024) return undefined;
        }
      }
    }
  }
  return changes;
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

function buildSheetsData(workbook: CalculationWorkbook, translated?: Record<string, string>): Matrices {
  const refIndex = translated ? undefined : buildWorkbookRefIndex(workbook);
  return Object.fromEntries(workbook.sheets.map((sheet, index) => [sheet.name, buildSheetMatrix(sheet, workbook, refIndex, translated, index)]));
}

function buildSheetMatrix(
  sheet: CalculationSheet,
  workbook: CalculationWorkbook,
  refIndex: ReturnType<typeof buildWorkbookRefIndex> | undefined,
  translated: Record<string, string> | undefined,
  sheetIndex: number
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
      if (translated && cell.kind === "formula" && cell.formula) {
        const formula = translated[`${sheetIndex}:${cell.row}:${cell.col}`];
        if (formula === undefined) throw new Error("Missing canonical formula translation.");
        matrixRow[cell.col - 1] = formula;
      } else {
        matrixRow[cell.col - 1] = toHyperFormulaValue(cell, sheet.name, refIndex!, workbook);
      }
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
  return literalHyperFormulaValue(cell);
}

function literalHyperFormulaValue(cell: CalculationCell): Scalar {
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
