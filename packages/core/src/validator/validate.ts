import { evaluate } from "../evaluator/evaluate.js";
import { parse } from "../parser/parse.js";
import type { Diagnostic, EvaluateOptions, ParseOptions, WorkbookAst } from "../shared/types.js";

export interface ValidateOptions extends ParseOptions, EvaluateOptions {
  structuralOnly?: boolean;
  warningsAsErrors?: boolean;
}

export interface ValidateResult {
  valid: boolean;
  diagnostics: Diagnostic[];
}

/** Parses and optionally evaluates source, returning validity and stable diagnostics. */
export async function validate(text: string, options: ValidateOptions = {}): Promise<ValidateResult> {
  const ast = parse(text, options);
  const evaluated = options.structuralOnly ? ast : await evaluate(ast, options);
  return validateDiagnostics(evaluated, options);
}

/** Shared validity rule for already parsed/evaluated workbooks. */
export function validateDiagnostics(workbook: WorkbookAst, options: Pick<ValidateOptions, "warningsAsErrors"> = {}): ValidateResult {
  return {
    valid: !workbook.diagnostics.some((diagnostic) => diagnostic.severity === "error" || options.warningsAsErrors === true),
    diagnostics: workbook.diagnostics
  };
}
