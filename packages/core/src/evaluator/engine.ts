import { diagnosticSeverity } from "../shared/types.js";
import type { DiagnosticCategory, DiagnosticCode, DiagnosticLevel, EvaluateOptions } from "../shared/types.js";
import type { CalculationCell, CalculationDelta, CalculationInput, CalculationSheet, CalculationWorkbook } from "./calculation.js";
import { currentCalculationOwner, materializeCalculation } from "./calculation-owner.js";
import type { CalculationOwner } from "./calculation-owner.js";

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

export async function evaluateFormulaCells(output: CalculationInput, options: EvaluateOptions): Promise<CalculationInput> {
  if (!(await loadHyperFormula(output))) {
    return output;
  }
  const ctor = hyperFormulaCtor;
  if (!ctor) {
    pushEvaluationDiagnostic(output, "error", "formula-engine-initialization-error", "runtime", "HyperFormula failed to initialize.");
    return output;
  }

  const owner = currentCalculationOwner(output);
  try {
    evaluateWithEngine(output, ctor, owner);
  } catch (err) {
    owner?.release?.();
    const message = err instanceof Error ? err.message : String(err);
    pushEvaluationDiagnostic(output, "error", "formula-evaluation-error", "runtime", `Formula evaluation failed: ${message}`);
    if (options.strict) throw err;
  }
  return output;
}

function evaluateWithEngine(input: CalculationInput, ctor: HyperFormulaCtor, owner: CalculationOwner | undefined): void {
  if (input.delta) {
    if (owner && evaluateDelta(input, owner, input.delta)) return;
    const full = materializeCalculation(input);
    if (!full) throw new Error("Calculation delta has no canonical base.");
    Object.assign(input, full);
    delete input.delta;
  }
  const sheetsData = buildSheetsData(input, input.translated);
  const hf = owner ? retainedEngine(owner, ctor, sheetsData) : ctor.buildFromSheets(sheetsData, { licenseKey: "gpl-v3" });
  try {
    if (owner) {
      const state = engines.get(owner);
      if (!state) throw new Error("Missing retained calculation graph");
      state.formulas = formulaProjection(input);
      state.translationDiagnostics = input.diagnostics.slice();
    }
    applyComputedValues(input, hf);
    if (owner) owner.evaluatedRevision = owner.revision;
  } finally {
    if (!owner) hf.destroy();
  }
}

interface RetainedEngine {
  hf: HyperFormulaEngine;
  matrices: Matrices;
  formulas: CalculationSheet[];
  translationDiagnostics: CalculationWorkbook["diagnostics"];
}
interface MatrixChange {
  sheet: number;
  row: number;
  col: number;
  value: Scalar;
}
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
        applyMatrixChanges(previous.hf, changes);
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
  return workbook.sheets.map((sheet) => ({
    name: sheet.name,
    columns: [],
    rows: sheet.rows.flatMap((row) => {
      const cells = row.cells.filter((cell) => cell.kind === "formula").map((cell) => ({ ...cell }));
      return cells.length ? [{ ...row, cells }] : [];
    })
  }));
}

function evaluateDelta(input: CalculationInput, owner: CalculationOwner, delta: CalculationDelta): boolean {
  const state = engines.get(owner);
  if (!state || delta.base !== owner.evaluatedRevision || delta.revision !== owner.revision) return false;
  const changes = deltaChanges(state, delta);
  if (!changes?.length) return false;
  try {
    applyMatrixChanges(state.hf, changes);
    for (const { matrixRow, col, value } of changes) matrixRow[col] = value;
    input.sheets = formulaProjection({ sheets: state.formulas, diagnostics: [] });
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

function applyMatrixChanges(hf: HyperFormulaEngine, changes: readonly MatrixChange[]): void {
  const batch = hf.batch?.bind(hf);
  const setCellContents = hf.setCellContents?.bind(hf);
  if (!batch || !setCellContents) throw new Error("Incremental calculation unavailable");
  batch(() => {
    for (const { sheet, row, col, value } of changes) setCellContents({ sheet, row, col }, [[value]]);
  });
}

function deltaChanges(state: RetainedEngine, delta: CalculationDelta): Array<MatrixChange & { matrixRow: Scalar[] }> | undefined {
  const changes: Array<MatrixChange & { matrixRow: Scalar[] }> = [];
  for (const { sheet, cell } of delta.cells) {
    const name = state.formulas[sheet]?.name;
    if (name === undefined || !["value", "empty"].includes(cell.kind)) return undefined;
    const row = cell.row - 1,
      col = cell.col - 1;
    const matrixRow = state.matrices[name]?.[row];
    const id = state.hf.getSheetId(name);
    if (id == null || !matrixRow || !validColumn(matrixRow, col)) return undefined;
    const value = literalHyperFormulaValue(cell);
    if (matrixRow[col] !== value) changes.push({ sheet: id, row, col, value, matrixRow });
  }
  return changes;
}

function matrixChanges(previous: RetainedEngine, next: Matrices): MatrixChange[] | undefined {
  const names = Object.keys(next),
    oldNames = Object.keys(previous.matrices);
  if (names.length !== oldNames.length || names.some((name, i) => name !== oldNames[i])) return undefined;
  const changes: MatrixChange[] = [];
  for (const [name, matrix] of Object.entries(next)) {
    const old = previous.matrices[name];
    const sheet = previous.hf.getSheetId(name);
    if (sheet == null || !old || !collectSheetChanges(sheet, old, matrix, changes)) return undefined;
  }
  return changes;
}

function collectSheetChanges(sheet: number, old: Matrix, matrix: Matrix, changes: MatrixChange[]): boolean {
  if (old.length !== matrix.length) return false;
  for (const [row, after] of matrix.entries()) {
    const before = old[row];
    if (!before || before.length !== after.length) return false;
    for (const [col, value] of after.entries()) {
      if (before[col] !== value) changes.push({ sheet, row, col, value });
      if (changes.length > 1024) return false;
    }
  }
  return true;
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
  return Object.fromEntries(workbook.sheets.map((sheet, index) => [sheet.name, buildSheetMatrix(sheet, translated, index)]));
}

function buildSheetMatrix(sheet: CalculationSheet, translated: Record<string, string> | undefined, sheetIndex: number): Array<Array<string | number | boolean | null>> {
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
      if (cell.kind === "formula" && cell.formula) {
        const formula = translated?.[`${sheetIndex}:${cell.row}:${cell.col}`];
        if (formula === undefined) throw new Error("Missing canonical formula translation.");
        matrixRow[cell.col - 1] = formula;
      } else {
        matrixRow[cell.col - 1] = literalHyperFormulaValue(cell);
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

function literalHyperFormulaValue(cell: CalculationCell): Scalar {
  // HyperFormula otherwise parses text again, including leading "=" and numeric identifiers.
  return cell.inferredType === "text" && typeof cell.value === "string" ? "'" + cell.value : cell.value;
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

function validColumn(row: Scalar[], col: number): boolean {
  return col >= 0 && col < row.length;
}
