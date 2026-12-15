import type { FormatSourceOptions } from "./shared/types.js";
import type { EvaluateOptions, ParsedCelloDocument, ParseOptions, RenderOptions, WorkbookAst } from "./shared/types.js";
import { checkStrict } from "./shared/types.js";
import { evaluateCalculation } from "./evaluator/native.js";
import type { ValidateOptions, ValidateResult } from "./validator/validate.js";
import { wrapWorkbookHtml } from "./renderer/shell.js";
import { createWasmHost } from "./wasm/host.js";
import type { WasmHost, WasmDocument, WasmExternalInput } from "./wasm/host.js";
import { cachedOptions, externalInputs } from "./wasm/external-inputs.js";

/**
 * Initialize one Rust runtime from the packaged WASM bytes. No network or file
 * access is implicit. Hosts decide how to load the asset and authorize files.
 * Source-based operations always use Rust; only formula evaluation and host I/O remain in JavaScript.
 */
export async function createCelloRuntime(bytes: BufferSource) {
  const host = await createWasmHost(bytes);
  function parseDocument(source: string, options: ParseOptions = {}): ParsedCelloDocument {
    const parsed = withExternalInputs(host, source, options, (inputs) => host.parseDocument(source, inputs, options));
    checkStrict(parsed.workbook.diagnostics, options);
    return parsed;
  }
  function parse(source: string, options: ParseOptions = {}): WorkbookAst {
    const workbook = withExternalInputs(host, source, options, (inputs) => host.parseWorkbook(source, inputs, options));
    checkStrict(workbook.diagnostics, options);
    return workbook;
  }
  function formatSource(source: string, options: FormatSourceOptions = {}): string {
    return host.formatSource(source, options.layout ?? "compact", options.range);
  }
  function open(source: string, options: ParseOptions): WasmDocument {
    return withExternalInputs(host, source, options, (inputs) => host.open(source, !inputs.length, inputs, options));
  }

  return {
    parseDocument, parse, formatSource,
    evaluate: async (source: string, options: ParseOptions & EvaluateOptions = {}) => evaluateDocument(open(source, options), options),
    prepareValidation: (source: string, options: ValidateOptions = {}) => prepareDocumentValidation(open(source, options), options),
    validate: async (source: string, options: ValidateOptions = {}) => prepareDocumentValidation(open(source, options), options).finish(),
    render: (source: string, options: RenderOptions = {}) => renderDocument(host, source, options)
  };
}

function withExternalInputs<T>(host: WasmHost, source: string, options: ParseOptions, execute: (inputs: readonly WasmExternalInput[]) => T): T {
    try {
      return execute([]);
    } catch (error) {
      // Only Rust discovers eligible paths. Retry with explicit authorized
      // results, never a different parser or an implicit filesystem read.
      const inputs = externalInputs(host, source, cachedOptions(options));
      if (!inputs.length) throw error;
      return execute(inputs);
    }
  }

  async function evaluateDocument(document: WasmDocument, options: ParseOptions & EvaluateOptions): Promise<WorkbookAst> {
    try {
      const ast = document.workbook();
      checkStrict(ast.diagnostics, options);
      const evaluated = await evaluateCalculation(document.calculation(), options);
      for (const [sheetIndex, sheet] of evaluated.sheets.entries()) {
        for (const row of sheet.rows) {
          for (const cell of row.cells) {
            if (cell.computed === undefined) continue;
            const target = ast.sheets[sheetIndex]?.rows[row.index - 1]?.cells[cell.col - 1];
            if (!target) throw new Error("Invalid canonical calculation address");
            target.computed = cell.computed;
          }
        }
      }
      ast.diagnostics.push(...evaluated.diagnostics);
      return ast;
    } finally {
      document.close();
    }
  }

  function prepareDocumentValidation(document: WasmDocument, options: ValidateOptions) {
    let completion: Promise<ValidateResult> | undefined;
    try {
      const { diagnostics } = document.summary();
      checkStrict(diagnostics, options);
      const input = options.structuralOnly ? undefined : document.calculation();
      return {
        diagnostics,
        requiresEvaluation: !!input && (input.ambiguous || input.sheets.length > 0),
        finish: () =>
          (completion ??= (async () => {
            const combined = input ? [...diagnostics, ...(await evaluateCalculation(input, options)).diagnostics] : diagnostics;
            return { valid: !combined.some((d) => d.severity === "error" || options.warningsAsErrors === true), diagnostics: combined };
          })())
      };
    } finally {
      document.close();
    }
  }

async function renderDocument(host: WasmHost, source: string, options: RenderOptions) {
      const parseOptions: ParseOptions = {
        ...(options.strict === undefined ? {} : { strict: options.strict }),
        ...(options.baseDir === undefined ? {} : { baseDir: options.baseDir }),
        ...(options.readExternalSource === undefined ? {} : { readExternalSource: options.readExternalSource })
      };
      const document = withExternalInputs(host, source, parseOptions, (inputs) => host.open(source, !inputs.length, inputs, parseOptions));
      try {
        // Each render owns its revision and any authorized external contents.
        const { diagnostics } = document.summary();
        checkStrict(diagnostics, parseOptions);
        if (diagnostics.some((d) => d.code === "duplicate-sheet-identity" || d.code === "duplicate-alias-identity")) {
          throw new Error("Cannot render a workbook with ambiguous sheet or alias identities.");
        }
        let evaluated = false;
        if (options.evaluate !== false) {
          const calculation = await evaluateCalculation(document.calculation(), options);
          const computed = calculation.sheets.flatMap((sheet, si) =>
            sheet.rows.flatMap((row) =>
              row.cells.flatMap((cell) =>
                cell.kind === "formula" && cell.computed !== undefined ? [{ sheet: si, row: row.index - 1, col: cell.col - 1, value: cell.computed }] : []
              )
            )
          );
          if (computed.length) {
            if (!document.setComputed(document.revision, computed)) throw new Error("Incomplete Rust calculation results");
            evaluated = true;
          }
        }
        const body = document.renderBody(evaluated, options.interactive === false ? "static" : "standalone");
        return await wrapWorkbookHtml(body, options, true);
      } finally {
        document.close();
      }
    }

export type CelloRuntime = Awaited<ReturnType<typeof createCelloRuntime>>;

export { DIAGNOSTIC_CODES } from "./shared/types.js";
export type { CelloSourceLayout, FormatSourceOptions } from "./shared/types.js";
export type {
  CellKind,
  CellNode,
  CelloCellSourceLocation,
  CelloRowSourceLocation,
  CelloSheetSourceLocation,
  CelloSourceMap,
  CelloSourceSpan,
  ColumnNode,
  Diagnostic,
  DiagnosticCategory,
  DiagnosticCode,
  DiagnosticContextValue,
  DiagnosticLevel,
  DiagnosticLocation,
  DiagnosticStage,
  EvaluateOptions,
  ExternalDependency,
  ExternalSourceLimits,
  InferredType,
  AliasDeclaration,
  AliasNamespace,
  Modifier,
  ParseOptions,
  ParsedCelloDocument,
  RenderOptions,
  RowKind,
  RowNode,
  SheetColumnsDefault,
  SheetFormat,
  SheetLayout,
  SheetNode,
  SheetRowsDefault,
  SheetView,
  ViewColumnRule,
  ViewSortDirection,
  WorkbookAst
} from "./shared/types.js";
export type { ValidateOptions, ValidateResult } from "./validator/validate.js";
