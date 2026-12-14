import { recordAmbiguousIdentity } from "./native.js";
export { evaluateCalculation } from "./native.js";
import type { EvaluateOptions, WorkbookAst } from "../shared/types.js";
import { deepClone, workbookHasFormulas } from "../shared/utils.js";
import { resolveWorkbookIdentity } from "../shared/identity.js";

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
  const { referenceTranslations } = await import("./reference-translations.js");
  return evaluateFormulaCells(output, options, referenceTranslations(output));
}

