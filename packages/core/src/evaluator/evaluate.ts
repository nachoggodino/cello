import { diagnosticSeverity } from "../shared/types.js";
import type { EvaluateOptions, WorkbookAst } from "../shared/types.js";
import { deepClone, workbookHasFormulas } from "../shared/utils.js";
import { resolveWorkbookIdentity } from "../shared/identity.js";

/** Evaluates formula cells in a cloned workbook and returns structured diagnostics. */
export async function evaluate(ast: WorkbookAst, options: EvaluateOptions = {}): Promise<WorkbookAst> {
  const output = deepClone(ast);

  const identity = resolveWorkbookIdentity(output);
  if (identity.ambiguous) {
    if (!output.diagnostics.some((diagnostic) => diagnostic.code === "duplicate-sheet-identity" || diagnostic.code === "duplicate-alias-identity")) {
      output.diagnostics.push(...identity.diagnostics);
    }
    output.diagnostics.push({
      ...diagnosticSeverity("error"),
      code: "ambiguous-workbook-identity",
      stage: "evaluate",
      category: "identity",
      message: "Formula evaluation was skipped because workbook identities are ambiguous."
    });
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
