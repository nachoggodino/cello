import type { Diagnostic, EvaluateOptions, ParseOptions } from "../shared/types.js";

export interface ValidateOptions extends ParseOptions, EvaluateOptions {
  structuralOnly?: boolean;
  warningsAsErrors?: boolean;
}

export interface ValidateResult {
  valid: boolean;
  diagnostics: Diagnostic[];
}

