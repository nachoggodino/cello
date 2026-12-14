import { parse } from "../../core/src/internal.js";
import { evaluateOwned, evaluateCalculation } from "../../core/src/evaluator/evaluate.js";
import type { CalculationInput } from "../../core/src/evaluator/calculation.js";
import type { EvaluateOptions, ParseOptions, WorkbookAst } from "../../core/src/internal.js";
import type { ComputedCellValues } from "./model.js";
import { rejectExternalSource } from "./options.js";
import type { SemanticEvaluation } from "./session-model.js";
import { computedCellValues } from "./semantic-evaluation.js";
export { computedCellValues, getCellAddressKey } from "./semantic-evaluation.js";

export interface EvaluateEditorWorkbookOptions {
  evaluate?: EvaluateOptions;
  parse?: Omit<ParseOptions, "readExternalSource"> & {
    readExternalSource?: ParseOptions["readExternalSource"];
  };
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

