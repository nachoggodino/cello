import { parseDocument as referenceParseDocument } from "./parser/parse.js";
import { formatSource as referenceFormatSource } from "./formatter/source-layout.js";
import type { FormatSourceOptions } from "./formatter/source-layout.js";
import type { Diagnostic, EvaluateOptions, ParsedCelloDocument, ParseOptions, RenderOptions, WorkbookAst } from "./shared/types.js";
import { evaluateCalculation, evaluateOwned } from "./evaluator/evaluate.js";
import { validateDiagnostics } from "./validator/validate.js";
import { workbookHasFormulas } from "./shared/utils.js";
import type { ValidateOptions, ValidateResult } from "./validator/validate.js";
import { renderWorkbookHtml, wrapWorkbookHtml } from "./renderer/render.js";
import { createWasmHost } from "./wasm/host.js";
import type { WasmDocument, WasmExternalInput } from "./wasm/host.js";
import { loadExternalSourceText } from "./parser/external-source.js";
import { createRustCommandBackend } from "../../editor-core/src/rust-backend.js";
import { createEditorSession } from "../../editor-core/src/session.js";
import type { CreateEditorSessionOptions } from "../../editor-core/src/session-model.js";


/**
 * Initialize one Rust runtime from the packaged WASM bytes. No network or file
 * access is implicit. Hosts decide how to load the asset and authorize files.
 * The reference implementation is still used for unsupported cutover cases.
 */
export async function createCelloRuntime(bytes: BufferSource) {
  const host = await createWasmHost(bytes);
  const canParse = (options: Pick<ParseOptions, "anonymousSheetName" | "externalLimits">) =>
    options.anonymousSheetName === undefined && options.externalLimits === undefined;
  function checkStrict(diagnostics: Diagnostic[],options: ParseOptions): void {
    const error = options.strict ? diagnostics.find(d => d.severity === "error") : undefined;
    if (error) throw new Error(`Parse error: ${error.message}${error.line ? ` (line ${error.line})` : ""}`);
  }
  // Capability reads are cached only for this operation, including failures.
  // A cutover fallback must never re-read a changed or rejected external file.
  function cachedOptions<T extends ParseOptions>(options: T): T {
    const read = options.readExternalSource;
    if (!read) return options;
    const cache = new Map<string, { text: string } | { error: unknown }>();
    return { ...options, readExternalSource(path, context) {
      let entry = cache.get(context.resolvedPath);
      if (!entry) {
        try { entry = { text: read(path, context) }; }
        catch (error) { entry = { error }; }
        cache.set(context.resolvedPath, entry);
      }
      if ("error" in entry) throw entry.error;
      return entry.text;
    }};
  }
  function externalInputs(source: string, options: ParseOptions): WasmExternalInput[] {
    // Only the canonical Rust parser determines which declarations are legal.
    // The host returns an authorized result or a bounded failure; Rust owns
    // the diagnostic, dependency and read-only source-map semantics.
    return host.externalRequests(source).map(path => {
      if (!options.readExternalSource) return {path,error:"This host did not provide external-source file access."};
      try { return {path,...loadExternalSourceText(options,path)}; }
      catch (error) { return {path,error:error instanceof Error ? error.message : String(error)}; }
    });
  }
  function parseDocument(source: string, options: ParseOptions = {}) {
    options = cachedOptions(options);
    let parsed: ParsedCelloDocument | undefined;
    if (canParse(options)) {
      try { parsed = host.parseDocument(source); }
      catch {
        try {
          const inputs = externalInputs(source, options);
          if (inputs.length) parsed = host.parseDocument(source, inputs);
        } catch { /* Preserve tolerant external-error diagnostics during cutover. */ }
      }
    }
    if (!parsed) return referenceParseDocument(source, options);
    checkStrict(parsed.workbook.diagnostics,options);
    return parsed;
  }
  function parse(source: string, options: ParseOptions = {}): WorkbookAst {
    return parseDocument(source, options).workbook;
  }
  function formatSource(source: string, options: FormatSourceOptions = {}): string {
    try { return host.formatSource(source, options.layout ?? "compact", options.range); }
    catch { /* Preserve reference behavior for unsupported regions. */ }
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
    try { return host.open(source, true); }
    catch {
      try {
        const inputs = externalInputs(source, options);
        return inputs.length ? host.open(source, false, inputs) : undefined;
      } catch { return undefined; }
    }
  }

  // The evaluator receives the native compact projection, not the public AST.
  // Merge only addressed computed values and evaluation diagnostics into the
  // requested output; validation does not need a full workbook at all.
  async function evaluate(source: string, options: ParseOptions & EvaluateOptions = {}): Promise<WorkbookAst> {
    options = cachedOptions(options);
    const document = open(source, options);
    if (!document) return evaluateOwned(referenceParseDocument(source, options).workbook, options);
    try {
      const ast = document.workbook();
      checkStrict(ast.diagnostics,options);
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
  // Parse once, retain only the native compact calculation input during a
  // host's debounce, and never reread external inputs to finish validation.
  function prepareValidation(source: string, options: ValidateOptions = {}) {
    options = cachedOptions(options);
    const document = open(source, options);
    let completion: Promise<ValidateResult> | undefined;
    if (!document) {
      const ast = referenceParseDocument(source, options).workbook;
      return {
        diagnostics: ast.diagnostics,
        requiresEvaluation: !options.structuralOnly && workbookHasFormulas(ast),
        finish: () => completion ??= (async () => validateDiagnostics(options.structuralOnly ? ast : await evaluateOwned(ast, options), options))()
      };
    }
    try {
      const { diagnostics } = document.summary();
      checkStrict(diagnostics,options);
      const input = options.structuralOnly ? undefined : document.calculation();
      return {
        diagnostics,
        requiresEvaluation: !!input && (input.ambiguous || input.sheets.length > 0),
        finish: () => completion ??= (async () => {
          const combined = input ? [...diagnostics, ...(await evaluateCalculation(input,options)).diagnostics] : diagnostics;
          return { valid: !combined.some(d => d.severity === "error" || options.warningsAsErrors === true), diagnostics: combined };
        })()
      };
    } finally { document.close(); }
  }
  return {
    parseDocument,
    parse,
    evaluate,
    formatSource,
    prepareValidation,
    async validate(source: string, options: ValidateOptions = {}) {
      return prepareValidation(source,options).finish();
    },
    async render(source: string, options: RenderOptions = {}) {
      const parseOptions = cachedOptions({
        ...(options.strict === undefined ? {} : { strict: options.strict }),
        ...(options.baseDir === undefined ? {} : { baseDir: options.baseDir }),
        ...(options.readExternalSource === undefined ? {} : { readExternalSource: options.readExternalSource })
      });
      const document = open(source, parseOptions);
      if (!document) return (await renderWorkbookHtml(source, { ...options, ...parseOptions }, true)).html;
      try {
        // Each render owns its revision and any authorized external contents.
        const { diagnostics } = document.summary();
        checkStrict(diagnostics,parseOptions);
        if (diagnostics.some(d => d.code === "duplicate-sheet-identity" || d.code === "duplicate-alias-identity")) {
          throw new Error("Cannot render a workbook with ambiguous sheet or alias identities.");
        }
        let evaluated = false;
        if (options.evaluate !== false) {
          const calculation = await evaluateCalculation(document.calculation(), options);
          const computed = calculation.sheets.flatMap((sheet, si) => sheet.rows.flatMap(row => row.cells.flatMap(cell =>
            cell.kind === "formula" && cell.computed !== undefined
              ? [{ sheet: si, row: row.index - 1, col: cell.col - 1, value: cell.computed }] : [])));
          if (computed.length) {
            if (!document.setComputed(document.revision, computed)) throw new Error("Incomplete Rust calculation results");
            evaluated = true;
          }
        }
        const body = document.renderBody(evaluated, options.interactive === false ? "static" : "standalone");
        return wrapWorkbookHtml(body, options, true);
      } finally { document.close(); }
    },
    createEditorSession(options: Omit<CreateEditorSessionOptions, "experimentalBackend">) {
      const backend = createRustCommandBackend(host);
      try {
        const session = createEditorSession({ ...options, experimentalBackend: backend });
        return { session, dispose: () => backend.dispose() };
      } catch (error) {
        backend.dispose();
        throw error;
      }
    }
  };
}

export type CelloRuntime = Awaited<ReturnType<typeof createCelloRuntime>>;
