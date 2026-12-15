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

export function createRustCommandBackend(host: WasmHost, options: ParseOptions = {}): RustCommandBackend {
  let disposed = false;
  let session: WasmDocument | undefined;
  let failure: ReturnType<RustCommandBackend["commandFailure"]>;
  let inputs: readonly WasmExternalInput[] = [];
  let calculationOwner = createCalculationOwner();
  let currentSource: string | undefined;
  let computedRevision = -1;
  let computedDocument: WasmDocument | undefined;
  let computedInput: Parameters<ProjectEditorView>[3] | undefined;
  let history: WasmHistory | undefined;
  const disposeDocument = () => {
    try {
      closeCalculationOwner(calculationOwner);
    } finally {
      calculationOwner = createCalculationOwner();
      session?.close();
      session = undefined;
      currentSource = undefined;
      inputs = [];
      computedDocument = undefined;
      computedInput = undefined;
      computedRevision = -1;
    }
  };
  const ensureLive = () => {
    if (disposed) throw new Error("Editor runtime session disposed.");
  };
  const synchronize = (source: string, retainInputs = false): WasmDocument | undefined => {
    if (disposed) return undefined;
    if (session && source !== currentSource) {
      if ((!inputs.length || retainInputs) && session.replace(session.revision, source)) currentSource = source;
      else if (retainInputs) return undefined;
      else disposeDocument();
    }
    if (!session) {
      try {
        session = host.open(source, true, [], options);
      } catch {
        inputs = externalInputs(host, source, cachedOptions({ ...options, readExternalSource: options.readExternalSource ?? rejectExternalSource }));
        if (!inputs.length) return undefined;
        session = host.open(source, false, inputs, options);
      }
      if (!session.detachHistory()) {
        disposeDocument();
        return undefined;
      }
      currentSource = source;
    }
    return session;
  };
  const synchronizeComputed = (document: WasmDocument, computed: Parameters<ProjectEditorView>[3]): boolean | undefined => {
    const evaluated = Object.keys(computed).length > 0;
    if (evaluated && (computedDocument !== document || computedRevision !== document.revision || computedInput !== computed)) {
      const values: WasmComputedCell[] = Object.entries(computed).map(([key, value]) => {
        const [sheet, row, col] = key.split(":").map(Number);
        if (sheet === undefined || row === undefined || col === undefined) throw new Error("Invalid computed cell address");
        return { sheet, row, col, value };
      });
      if (!document.setComputed(document.revision, values)) return undefined;
      computedDocument = document;
      computedRevision = document.revision;
      computedInput = computed;
    }
    return evaluated;
  };
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      failure = undefined;
      try {
        disposeDocument();
      } finally {
        history?.close();
        history = undefined;
      }
    },
    filterValid: (source) => !disposed && host.filterValid(source),
    commandFailure: () => failure,
    createHistory(limit) {
      if (disposed) return undefined;
      try {
        history?.close();
        history = host.createHistory(limit);
        return history;
      } catch {
        history = undefined;
        return undefined;
      }
    },
    tryFormat(source, layout) {
      if (disposed) return undefined;
      try {
        const next = host.formatSource(source, layout);
        if (next !== source && session && currentSource === source && inputs.length) {
          // Formatting is not an external refresh: keep the exact authorized
          // input snapshot when the source layout alone changes.
          if (!session.replace(session.revision, next)) return undefined;
          currentSource = next;
        }
        return next;
      } catch {
        return undefined;
      }
    },
    tryDescribe(source, retainInputs) {
      const result = (() => {
        try {
          const document = synchronize(source, retainInputs);
          if (!document) return undefined;
          const revision = document.revision;
          const summary = document.summary(revision);
          // Old revision queries must use the exact same authorized file
          // contents, never reopen a live path after a source edit.
          const captured = inputs;
          const isCurrent = () => session === document && currentSource === source && document.revision === revision;
          const read = <T>(query: (handle: WasmDocument) => T): T => {
            ensureLive();
            if (isCurrent()) return query(document);
            const isolated = host.open(source, !captured.length, captured, options);
            try {
              return query(isolated);
            } finally {
              isolated.close();
            }
          };
          return {
            summary,
            materialize: () => {
              ensureLive();
              return isCurrent() ? document.snapshot(revision) : host.parseDocument(source, captured, options);
            },
            materializeWorkbook: () => projectWorkbook(read)
          };
        } catch {
          disposeDocument();
          return undefined;
        }
      })();
      if (result) checkStrict(result.summary.diagnostics, options);
      return result;
    },
    tryParse(source) {
      let result: ParsedCelloDocument | undefined;
      try {
        result = synchronize(source)?.snapshot();
      } catch {
        disposeDocument();
        return undefined;
      }
      if (result) checkStrict(result.workbook.diagnostics, options);
      return result;
    },
    tryCalculation(source) {
      try {
        const document = synchronize(source);
        if (!document) return undefined;
        const revision = document.revision;
        const captured = inputs;
        const delta = calculationOwner.release && calculationOwner.evaluatedRevision >= 0 ? document.calculationDelta(calculationOwner.evaluatedRevision, revision) : undefined;
        if (delta)
          return bindCalculation({ ambiguous: false, sheets: [], diagnostics: [], delta }, calculationOwner, revision, () => {
            ensureLive();
            if (session === document && currentSource === source && document.revision === revision) return document.calculation(revision);
            const isolated = host.open(source, !captured.length, captured, options);
            try {
              return isolated.calculation();
            } finally {
              isolated.close();
            }
          });
        return bindCalculation(document.calculation(), calculationOwner, revision);
      } catch {
        disposeDocument();
        return undefined;
      }
    },
    tryProject(source, sheet, rules, computed) {
      try {
        const document = synchronize(source);
        if (!document) return undefined;
        // Only formula results cross this boundary, and only once for a
        // particular revision and evaluation result. Missing results fail
        // atomically (the UI may still be waiting for HyperFormula).
        const evaluated = synchronizeComputed(document, computed);
        if (evaluated === undefined) return undefined;
        return document.projectCollated(sheet, rules, evaluated);
      } catch {
        // Unsupported projection must not destroy the live document/history.
        return undefined;
      }
    },
    tryRender(source, computed, interactive, hosted) {
      try {
        const document = synchronize(source);
        if (!document) return undefined;
        const evaluated = synchronizeComputed(document, computed);
        if (evaluated === undefined) return undefined;
        return document.renderBody(evaluated, interactive ? (hosted ? "hosted" : "standalone") : "static");
      } catch {
        return undefined;
      }
    },
    tryVerifiedScalar(source, command, layout) {
      if (command.type !== "update-cell" || typeof command.source !== "string" || !["source", "content", "raw"].includes(command.mode)) return undefined;
      try {
        const document = synchronize(source);
        const { sheetIndex, rowIndex, colIndex } = command.address;
        if (!document || !document.edit(document.revision, sheetIndex, rowIndex, colIndex, command.source, layout)) return undefined;
        return (currentSource = document.source());
      } catch {
        disposeDocument();
        return undefined;
      }
    },
    tryCommand(source, command, layout) {
      failure = undefined;
      try {
        const document = synchronize(source);
        if (!document) return undefined;
        const result = document.command(document.revision, command, layout);
        if (!result.ok) {
          failure = { reason: result.reason, message: result.message };
          return undefined;
        }
        currentSource = document.source();
        return currentSource;
      } catch {
        disposeDocument();
        return undefined;
      }
    }
  };
}
