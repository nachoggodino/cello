import { diagnosticSeverity } from "../shared/types.js";
import type { EvaluateOptions } from "../shared/types.js";
import type { CalculationInput, CalculationWorkbook } from "./calculation.js";

/** Evaluate the projection produced by Rust without reconstructing a workbook. */
export async function evaluateCalculation(input: CalculationInput, options: EvaluateOptions = {}): Promise<CalculationInput> {
  if (input.ambiguous) {
    recordAmbiguousIdentity(input);
    if (options.strict) throw new Error("Formula evaluation failed: workbook identities are ambiguous.");
    return input;
  }
  if (!input.delta && input.sheets.length === 0) return input;
  const { evaluateFormulaCells } = await import("./engine.js");
  return evaluateFormulaCells(input, options);
}

export function recordAmbiguousIdentity(output: CalculationWorkbook): void {
  output.diagnostics.push({
    ...diagnosticSeverity("error"),
    code: "ambiguous-workbook-identity",
    stage: "evaluate",
    category: "identity",
    message: "Formula evaluation was skipped because workbook identities are ambiguous."
  });
}
