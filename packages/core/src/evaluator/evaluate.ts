import { diagnosticSeverity } from "../shared/types.js";
import type { EvaluateOptions, WorkbookAst } from "../shared/types.js";
import { deepClone, workbookHasFormulas } from "../shared/utils.js";
import { resolveWorkbookIdentity } from "../shared/identity.js";
import type { CalculationInput, CalculationWorkbook } from "./calculation.js";

/** Evaluates formula cells in a cloned workbook and returns structured diagnostics. */
export async function evaluate(ast: WorkbookAst, options: EvaluateOptions = {}): Promise<WorkbookAst> {
  return evaluateOwned(deepClone(ast), options);
}

/** Evaluates an exclusively owned AST received from the Rust boundary. */
export async function evaluateOwned(output: WorkbookAst, options: EvaluateOptions = {}): Promise<WorkbookAst> {
  const identity = resolveWorkbookIdentity(output);
  if (identity.ambiguous) {
    if (!output.diagnostics.some((diagnostic) => diagnostic.code === "duplicate-sheet-identity" || diagnostic.code === "duplicate-alias-identity")) {
      output.diagnostics.push(...identity.diagnostics);
    }
    recordAmbiguousIdentity(output);
    if (options.strict) {
      throw new Error("Formula evaluation failed: workbook identities are ambiguous.");
    }
    return output;
  }

  if (!workbookHasFormulas(output)) {
    return output;
  }

  const { evaluateFormulaCells } = await import("./engine.js");
  return evaluateFormulaCells(output, options);
}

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

function recordAmbiguousIdentity(output: CalculationWorkbook): void {
  output.diagnostics.push({
    ...diagnosticSeverity("error"),
    code: "ambiguous-workbook-identity",
    stage: "evaluate",
    category: "identity",
    message: "Formula evaluation was skipped because workbook identities are ambiguous."
  });
}
