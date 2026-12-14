import { parse } from "../../core/src/internal.js";
import { evaluateOwned, evaluateCalculation } from "../../core/src/evaluator/evaluate.js";
import type { CalculationInput, CalculationWorkbook } from "../../core/src/evaluator/calculation.js";
import type { EvaluateOptions, ParseOptions, WorkbookAst } from "../../core/src/internal.js";
import type { CellAddress, ComputedCellValues } from "./model.js";
import { rejectExternalSource } from "./options.js";
import type { SemanticEvaluation } from "./session-model.js";

export interface EvaluateEditorWorkbookOptions {
  evaluate?: EvaluateOptions;
  parse?: Omit<ParseOptions, "readExternalSource"> & {
    readExternalSource?: ParseOptions["readExternalSource"];
  };
}

export function getCellAddressKey(address: CellAddress): string {
  return `${address.sheetIndex}:${address.rowIndex}:${address.colIndex}`;
}

export async function evaluateEditorWorkbookSource(source: string, options: EvaluateEditorWorkbookOptions = {}): Promise<ComputedCellValues> {
  const ast = parse(source, {
    ...options.parse,
    readExternalSource: options.parse?.readExternalSource ?? rejectExternalSource
  });
  return evaluateEditorWorkbookAst(ast, options.evaluate);
}

/** The incoming AST belongs exclusively to this evaluation. */
export async function evaluateEditorWorkbookAst(ast: WorkbookAst, options?: EvaluateOptions): Promise<ComputedCellValues> {
  return computedCellValues(await evaluateOwned(ast, options));
}

/** Host calculation adapter; only compact results survive the owned AST. */
export async function evaluateSemanticWorkbook(ast: WorkbookAst | CalculationInput): Promise<SemanticEvaluation> {
  const evaluated = "ambiguous" in ast ? await evaluateCalculation(ast) : await evaluateOwned(ast);
  return {
    values: computedCellValues(evaluated),
    diagnostics: evaluated.diagnostics.filter(d => d.stage === "evaluate"),
    ambiguous: evaluated.diagnostics.some(d => d.code === "ambiguous-workbook-identity")
  };
}

/** Extract only evaluated cells, not literal cells or unevaluated formulas. */
export function computedCellValues(evaluated: CalculationWorkbook): ComputedCellValues {
  const values: ComputedCellValues = {};

  for (const [sheetIndex, sheet] of evaluated.sheets.entries()) {
    for (const row of sheet.rows) {
      for (const cell of row.cells) {
        if (cell.kind === "formula" && cell.computed !== undefined) {
          values[getCellAddressKey({ sheetIndex, rowIndex: row.index - 1, colIndex: cell.col - 1 })] = cell.computed ?? null;
        }
      }
    }
  }

  return values;
}
