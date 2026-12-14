import { parseDocument as referenceParseDocument } from "./parser/parse.js";
import { formatSource as referenceFormatSource } from "./formatter/source-layout.js";
import type { FormatSourceOptions } from "./formatter/source-layout.js";
import type { EvaluateOptions, ParseOptions, RenderOptions, WorkbookAst } from "./shared/types.js";
import { evaluateCalculation, evaluateOwned } from "./evaluator/evaluate.js";
import { validateDiagnostics } from "./validator/validate.js";
import type { ValidateOptions } from "./validator/validate.js";
import { renderWorkbookHtml, renderOwnedWorkbookHtml, wrapWorkbookHtml } from "./renderer/render.js";
import { createWasmHost } from "./wasm/host.js";
import type { WasmDocument } from "./wasm/host.js";
import { createRustCommandBackend } from "../../editor-core/src/rust-backend.js";
import { createEditorSession } from "../../editor-core/src/session.js";
import type { CreateEditorSessionOptions } from "../../editor-core/src/session-model.js";
import { computedCellValues, evaluateSemanticWorkbook } from "../../editor-core/src/evaluation.js";

/**
 * Initialize one Rust runtime from the packaged WASM bytes. No network or file
 * access is implicit. Hosts decide how to load the asset and authorize files.
 * The reference implementation is still used for unsupported cutover cases.
 */
export async function createCelloRuntime(bytes: BufferSource) {
  const host = await createWasmHost(bytes);
  const canParse = (options: Pick<ParseOptions, "strict" | "anonymousSheetName" | "externalLimits">) =>
    options.strict !== true && options.anonymousSheetName === undefined && options.externalLimits === undefined;
  function parseDocument(source: string, options: ParseOptions = {}) {
    if (canParse(options)) {
      try { return host.parseDocument(source); }
      catch { /* Unsupported source, including host-managed external sources. */ }
    }
    return referenceParseDocument(source, options);
  }
  function parse(source: string, options: ParseOptions = {}): WorkbookAst {
    return parseDocument(source, options).workbook;
  }
  function formatSource(source: string, options: FormatSourceOptions = {}): string {
    if (options.range === undefined) {
      try { return host.formatSource(source, options.layout ?? "compact"); }
      catch { /* Preserve reference behavior for unsupported regions. */ }
    }
    const candidate = referenceFormatSource(source, options);
    if (candidate === source) return source;
    // The formatting contract never permits loss of a source cell, even when
    // the reference formatter has to handle incomplete or unsupported syntax.
    const optionsForCheck = { readExternalSource: () => "" };
    if (JSON.stringify(referenceParseDocument(source, optionsForCheck).workbook) !== JSON.stringify(referenceParseDocument(candidate, optionsForCheck).workbook)) {
      throw new Error("Formatting changed workbook semantics, so the source change was discarded.");
    }
    return candidate;
  }
  function open(source: string, options: ParseOptions): WasmDocument | undefined {
    if (!canParse(options)) return undefined;
    try { return host.open(source, true); } catch { return undefined; }
  }

  // The evaluator receives the native compact projection, not the public AST.
  // Merge only addressed computed values and evaluation diagnostics into the
  // requested output; validation does not need a full workbook at all.
  async function evaluate(source: string, options: ParseOptions & EvaluateOptions = {}): Promise<WorkbookAst> {
    const document = open(source, options);
    if (!document) return evaluateOwned(parse(source, options), options);
    try {
      const ast = document.workbook();
      const evaluated = await evaluateCalculation(document.calculation(), options);
      for (const [sheetIndex, sheet] of evaluated.sheets.entries()) {
        for (const row of sheet.rows) {
          for (const cell of row.cells) {
            if (cell.computed !== undefined) ast.sheets[sheetIndex]!.rows[row.index - 1]!.cells[cell.col - 1]!.computed = cell.computed;
          }
        }
      }
      ast.diagnostics.push(...evaluated.diagnostics);
      return ast;
    } finally { document.close(); }
  }
  return {
    parseDocument,
    parse,
    evaluate,
    formatSource,
    async validate(source: string, options: ValidateOptions = {}) {
      const document = open(source, options);
      if (!document) {
        const ast = parse(source, options);
        return validateDiagnostics(options.structuralOnly ? ast : await evaluateOwned(ast, options), options);
      }
      try {
        const { diagnostics } = document.summary();
        if (!options.structuralOnly) diagnostics.push(...(await evaluateCalculation(document.calculation(), options)).diagnostics);
        return { valid: !diagnostics.some(d => d.severity === "error" || options.warningsAsErrors === true), diagnostics };
      } finally { document.close(); }
    },
    async render(source: string, options: RenderOptions = {}) {
      // A render owns an isolated retained handle, so overlapping async
      // HyperFormula evaluations cannot overwrite another render's revision.
      const backend = createRustCommandBackend(host);
      try {
        const input = canParse(options) ? backend.tryCalculation(source) : undefined;
        if (input) {
          if (input.ambiguous) throw new Error("Cannot render a workbook with ambiguous sheet or alias identities.");
          const values = options.evaluate === false ? {} : (await evaluateSemanticWorkbook(input)).values;
          const body = backend.tryRender(source, values, options.interactive !== false, false);
          if (body !== undefined) return wrapWorkbookHtml(body, options, true);
        }
        const workbook = canParse(options) ? backend.tryWorkbook(source) : undefined;
        if (!workbook) return (await renderWorkbookHtml(source, options, true)).html;
        return (await renderOwnedWorkbookHtml(workbook, options, true, (evaluated, interactive, hosted) =>
          backend.tryRender(source, computedCellValues(evaluated), interactive, hosted))).html;
      } finally { backend.dispose(); }
    },
    createEditorSession(options: Omit<CreateEditorSessionOptions, "experimentalBackend">) {
      const backend = createRustCommandBackend(host);
      try {
        const session = createEditorSession({ ...options, experimentalBackend: backend });
        session.refreshBackend?.();
        return { session, dispose: () => backend.dispose() };
      } catch (error) {
        backend.dispose();
        throw error;
      }
    }
  };
}

export type CelloRuntime = Awaited<ReturnType<typeof createCelloRuntime>>;
