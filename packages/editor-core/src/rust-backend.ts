// Host adapter for native document operations. The document semantics
// remain in Rust; the host manages WASM ownership and external capabilities.
import type { EditorDocumentCommand } from "./document-command-model.js";
import type { ParsedCelloDocument } from "../../core/src/shared/types.js";
import type { CalculationInput } from "../../core/src/evaluator/calculation.js";
import { bindCalculation, closeCalculationOwner, createCalculationOwner } from "../../core/src/evaluator/calculation-owner.js";
import type { WasmHost, WasmDocument, WasmComputedCell, WasmHistory, WasmExternalInput } from "../../core/src/wasm/host.js";

import type { ProjectEditorView, RenderEditorBody } from "./session-model.js";
import type { DescribeEditorDocument } from "./document-projection.js";
import { createEditorWorkbookFromProjection } from "./workbook.js";
import type { VisualRowNode, ParseOptions } from "../../core/src/shared/types.js";
import { checkStrict } from "../../core/src/shared/types.js";
import { cachedOptions, externalInputs } from "../../core/src/wasm/external-inputs.js";
import { rejectExternalSource } from "./options.js";

type Layout = "compact" | "pretty";
export interface RustCommandBackend {
  tryVerifiedScalar(source: string, command: EditorDocumentCommand, layout: Layout): string | undefined;
  tryCommand(source: string, command: EditorDocumentCommand, layout: Layout): string | undefined;
  commandFailure(): { reason: "invalid-command" | "unsupported-source-region"; message: string } | undefined;
  tryParse(source: string): ParsedCelloDocument | undefined;
  tryDescribe: DescribeEditorDocument;
  tryFormat(source: string, layout: Layout): string | undefined;
  tryCalculation(source: string): CalculationInput | undefined;
  tryProject: ProjectEditorView;
  tryRender: RenderEditorBody;
  filterValid(source: string): boolean;
  createHistory(limit: number): WasmHistory | undefined;
  dispose(): void;
}
function projectWorkbook(read: <T>(query: (handle: WasmDocument) => T) => T) {
  return createEditorWorkbookFromProjection(
    read((handle) => handle.visualMetadata()),
    (sheet, count) =>
      read((handle) => {
        const rows: VisualRowNode[] = [];
        for (let start = 0; start < count; start += 1000) rows.push(...handle.window(sheet, start, Math.min(1000, count - start)));
        return rows;
      })
  );
}

class NativeBackend {
  constructor(private readonly host: WasmHost, private readonly options: ParseOptions) {}
  private disposed = false;
  private session: WasmDocument | undefined;
  private failure: ReturnType<RustCommandBackend["commandFailure"]>;
  private inputs: readonly WasmExternalInput[] = [];
  private calculationOwner = createCalculationOwner();
  private currentSource: string | undefined;
  private computedRevision = -1;
  private computedDocument: WasmDocument | undefined;
  private computedInput: Parameters<ProjectEditorView>[3] | undefined;
  private history: WasmHistory | undefined;
  private disposeDocument = () => {
    try {
      closeCalculationOwner(this.calculationOwner);
    } finally {
      this.calculationOwner = createCalculationOwner();
      this.session?.close();
      this.session = undefined;
      this.currentSource = undefined;
      this.inputs = [];
      this.computedDocument = undefined;
      this.computedInput = undefined;
      this.computedRevision = -1;
    }
  };
  private ensureLive = () => {
    if (this.disposed) throw new Error("Editor runtime session disposed.");
  };
  private synchronize(source: string, retainInputs = false): WasmDocument | undefined {
    if (this.disposed) return undefined;
    if (this.session && source !== this.currentSource) {
      if ((!this.inputs.length || retainInputs) && this.session.replace(this.session.revision, source)) this.currentSource = source;
      else if (retainInputs) return undefined;
      else this.disposeDocument();
    }
    return this.session ?? this.openNative(source);
  }

  private openNative(source: string): WasmDocument | undefined {
    try {
      this.session = this.host.open(source, true, [], this.options);
    } catch {
      this.inputs = externalInputs(this.host, source, cachedOptions({ ...this.options, readExternalSource: this.options.readExternalSource ?? rejectExternalSource }));
      if (!this.inputs.length) return undefined;
      this.session = this.host.open(source, false, this.inputs, this.options);
    }
    if (!this.session.detachHistory()) {
      this.disposeDocument();
      return undefined;
    }
    this.currentSource = source;
    return this.session;
  }

  private synchronizeComputed = (document: WasmDocument, computed: Parameters<ProjectEditorView>[3]): boolean | undefined => {
    const evaluated = Object.keys(computed).length > 0;
    if (evaluated && (this.computedDocument !== document || this.computedRevision !== document.revision || this.computedInput !== computed)) {
      const values: WasmComputedCell[] = Object.entries(computed).map(([key, value]) => {
        const [sheet, row, col] = key.split(":").map(Number);
        if (sheet === undefined || row === undefined || col === undefined) throw new Error("Invalid computed cell address");
        return { sheet, row, col, value };
      });
      if (!document.setComputed(document.revision, values)) return undefined;
      this.computedDocument = document;
      this.computedRevision = document.revision;
      this.computedInput = computed;
    }
    return evaluated;
  };
    dispose() {
      if (this.disposed) return;
      this.disposed = true;
      this.failure = undefined;
      try {
        this.disposeDocument();
      } finally {
        this.history?.close();
        this.history = undefined;
      }
    }
    filterValid(source: string) { return !this.disposed && this.host.filterValid(source); }
    commandFailure() { return this.failure; }
    createHistory(limit: number) {
      if (this.disposed) return undefined;
      try {
        this.history?.close();
        this.history = this.host.createHistory(limit);
        return this.history;
      } catch {
        this.history = undefined;
        return undefined;
      }
    }
    tryFormat(source: string, layout: Layout) {
      if (this.disposed) return undefined;
      try {
        const next = this.host.formatSource(source, layout);
        if (next !== source && this.session && this.currentSource === source && this.inputs.length) {
          // Formatting is not an external refresh: keep the exact authorized
          // input snapshot when the source layout alone changes.
          if (!this.session.replace(this.session.revision, next)) return undefined;
          this.currentSource = next;
        }
        return next;
      } catch {
        return undefined;
      }
    }
    tryDescribe(source: string, retainInputs?: boolean) {
      const result = (() => {
        try {
          const document = this.synchronize(source, retainInputs);
          if (!document) return undefined;
          const revision = document.revision;
          const summary = document.summary(revision);
          // Old revision queries must use the exact same authorized file
          // contents, never reopen a live path after a source edit.
          const captured = this.inputs;
          const isCurrent = () => this.session === document && this.currentSource === source && document.revision === revision;
          const read = <T>(query: (handle: WasmDocument) => T): T => {
            this.ensureLive();
            if (isCurrent()) return query(document);
            const isolated = this.host.open(source, !captured.length, captured, this.options);
            try {
              return query(isolated);
            } finally {
              isolated.close();
            }
          };
          return {
            summary,
            materialize: () => {
              this.ensureLive();
              return isCurrent() ? document.snapshot(revision) : this.host.parseDocument(source, captured, this.options);
            },
            materializeWorkbook: () => projectWorkbook(read)
          };
        } catch {
          this.disposeDocument();
          return undefined;
        }
      })();
      if (result) checkStrict(result.summary.diagnostics, this.options);
      return result;
    }
    tryParse(source: string) {
      let result: ParsedCelloDocument | undefined;
      try {
        result = this.synchronize(source)?.snapshot();
      } catch {
        this.disposeDocument();
        return undefined;
      }
      if (result) checkStrict(result.workbook.diagnostics, this.options);
      return result;
    }
    tryCalculation(source: string) {
      try {
        const document = this.synchronize(source);
        if (!document) return undefined;
        const revision = document.revision;
        const captured = this.inputs;
        const delta = this.calculationOwner.release && this.calculationOwner.evaluatedRevision >= 0 ? document.calculationDelta(this.calculationOwner.evaluatedRevision, revision) : undefined;
        if (delta)
          return bindCalculation({ ambiguous: false, sheets: [], diagnostics: [], delta }, this.calculationOwner, revision, () => {
            this.ensureLive();
            if (this.session === document && this.currentSource === source && document.revision === revision) return document.calculation(revision);
            const isolated = this.host.open(source, !captured.length, captured, this.options);
            try {
              return isolated.calculation();
            } finally {
              isolated.close();
            }
          });
        return bindCalculation(document.calculation(), this.calculationOwner, revision);
      } catch {
        this.disposeDocument();
        return undefined;
      }
    }
    tryProject(...args: Parameters<ProjectEditorView>) {
      const [source, sheet, rules, computed] = args;
      try {
        const document = this.synchronize(source);
        if (!document) return undefined;
        // Only formula results cross this boundary, and only once for a
        // particular revision and evaluation result. Missing results fail
        // atomically (the UI may still be waiting for HyperFormula).
        const evaluated = this.synchronizeComputed(document, computed);
        if (evaluated === undefined) return undefined;
        return document.projectCollated(sheet, rules, evaluated);
      } catch {
        // Unsupported projection must not destroy the live document/this.history.
        return undefined;
      }
    }
    tryRender(...args: Parameters<RenderEditorBody>) {
      const [source, computed, interactive, hosted] = args;
      try {
        const document = this.synchronize(source);
        if (!document) return undefined;
        const evaluated = this.synchronizeComputed(document, computed);
        if (evaluated === undefined) return undefined;
        return document.renderBody(evaluated, interactive ? (hosted ? "hosted" : "standalone") : "static");
      } catch {
        return undefined;
      }
    }
    tryVerifiedScalar(source: string, command: EditorDocumentCommand, layout: Layout) {
      if (command.type !== "update-cell" || typeof command.source !== "string" || !["source", "content", "raw"].includes(command.mode)) return undefined;
      try {
        const document = this.synchronize(source);
        const { sheetIndex, rowIndex, colIndex } = command.address;
        if (!document || !document.edit(document.revision, sheetIndex, rowIndex, colIndex, command.source, layout)) return undefined;
        return (this.currentSource = document.source());
      } catch {
        this.disposeDocument();
        return undefined;
      }
    }
    tryCommand(source: string, command: EditorDocumentCommand, layout: Layout) {
      this.failure = undefined;
      try {
        const document = this.synchronize(source);
        if (!document) return undefined;
        const result = document.command(document.revision, command, layout);
        if (!result.ok) {
          this.failure = { reason: result.reason, message: result.message };
          return undefined;
        }
        this.currentSource = document.source();
        return this.currentSource;
      } catch {
        this.disposeDocument();
        return undefined;
      }
    }
}

export function createRustCommandBackend(host: WasmHost, options: ParseOptions = {}): RustCommandBackend {
  const backend = new NativeBackend(host, options);
  return {
    dispose: backend.dispose.bind(backend),
    filterValid: backend.filterValid.bind(backend),
    commandFailure: backend.commandFailure.bind(backend),
    createHistory: backend.createHistory.bind(backend),
    tryFormat: backend.tryFormat.bind(backend),
    tryDescribe: backend.tryDescribe.bind(backend),
    tryParse: backend.tryParse.bind(backend),
    tryCalculation: backend.tryCalculation.bind(backend),
    tryProject: backend.tryProject.bind(backend),
    tryRender: backend.tryRender.bind(backend),
    tryVerifiedScalar: backend.tryVerifiedScalar.bind(backend),
    tryCommand: backend.tryCommand.bind(backend)
  };
}
