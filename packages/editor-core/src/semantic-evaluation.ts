import { evaluateCalculation } from "../../core/src/evaluator/native.js";
import type { CalculationInput, CalculationWorkbook } from "../../core/src/evaluator/calculation.js";
import type { WorkbookAst } from "../../core/src/shared/types.js";
import type { CellAddress, ComputedCellValues } from "./model.js";
import type { SemanticEvaluation } from "./session-model.js";

export function getCellAddressKey(address: CellAddress): string {
  return `${address.sheetIndex}:${address.rowIndex}:${address.colIndex}`;
}

export async function evaluateNativeSemanticWorkbook(input: WorkbookAst | CalculationInput): Promise<SemanticEvaluation> {
  if (!("ambiguous" in input)) throw new Error("Native calculation input required.");
  const evaluated = await evaluateCalculation(input);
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
