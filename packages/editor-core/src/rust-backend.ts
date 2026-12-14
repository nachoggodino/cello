// Host adapter for native document operations; UI state and the remaining
// cutover fallbacks are owned by editor-core.
import type { EditorDocumentCommand } from "./document-command-model.js";
import type { ParsedCelloDocument, WorkbookAst } from "../../core/src/shared/types.js";
import type { CalculationInput } from "../../core/src/evaluator/calculation.js";
import { bindCalculation, closeCalculationOwner, createCalculationOwner } from "../../core/src/evaluator/calculation-owner.js";
import type { WasmHost, WasmDocument, WasmCellEdit, WasmComputedCell, WasmHistory, WasmExternalInput } from "../../core/src/wasm/host.js";

import type { ProjectEditorView, RenderEditorBody } from "./execute-command.js";
import type { DescribeEditorDocument } from "./document-projection.js";
import { createEditorWorkbookFromAst, createEditorWorkbookFromProjection } from "./workbook.js";
import { validateEditorLeaf } from "./validate-leaf.js";
import { parsePersistedEditorCommand, createPersistedEditorCommand } from "./persisted-command.js";
import type { RowNode, ParseOptions } from "../../core/src/shared/types.js";
import { checkStrict } from "../../core/src/shared/types.js";
import { cachedOptions, externalInputs } from "../../core/src/wasm/external-inputs.js";
import { rejectExternalSource } from "./options.js";

type Layout = "compact" | "pretty";
export interface RustCommandBackend {
  tryVerifiedScalar(source: string, command: EditorDocumentCommand, layout: Layout): string | undefined;
  tryCommand(source: string, command: EditorDocumentCommand, layout: Layout): string | undefined;
  tryParse(source: string): ParsedCelloDocument | undefined;
  tryDescribe: DescribeEditorDocument;
  tryFormat(source: string, layout: Layout): string | undefined;
  tryWorkbook(source: string): WorkbookAst | undefined;
  tryCalculation(source: string): CalculationInput | undefined;
  tryProject: ProjectEditorView;
  tryRender: RenderEditorBody;
  filterValid(source: string): boolean;
  createHistory(limit: number): WasmHistory | undefined;
  dispose(): void;
}
const MAX_INDEX = 0xffffffff;
const validIndex = (value: number): boolean => Number.isSafeInteger(value) && value >= 0 && value < MAX_INDEX;
const validOptionalIndex = (value: number | undefined): boolean => value === undefined || validIndex(value);
// All command variants have a native dispatcher. Only these indexes need
// an early guard against the WASM optional-index sentinel; the host checks
// all remaining ABI arguments and Rust rejects invalid commands.
function supportsCommand(command: EditorDocumentCommand): boolean {
  if ("sheetIndex" in command && !validIndex(command.sheetIndex)) return false;
  switch (command.type) {
    case "update-cell":
      return [command.address.sheetIndex, command.address.rowIndex, command.address.colIndex].every(validIndex);
    case "add-row": return validOptionalIndex(command.afterRowIndex);
    case "add-column": return validOptionalIndex(command.afterColIndex);
    default: return true;
  }
}

// Translate UI range coordinates to the core's existing atomic token-batch
// contract. Rust validates every address and token before publishing a revision.
function rangeEdits(command: Extract<EditorDocumentCommand, { type: "fill-range" | "clear-range" | "paste-matrix" }>): WasmCellEdit[] | undefined {
  const edits: WasmCellEdit[] = [];
  if (command.type === "paste-matrix") {
    const { sheetIndex: sheet, rowIndex, colIndex } = command.start;
    if (![sheet, rowIndex, colIndex].every(validIndex)) return undefined;
    for (const [r, values] of command.matrix.entries()) {
      if (edits.length + values.length > 10_000) return undefined;
      for (const [c, replacement] of values.entries()) {
        const row = rowIndex + r, col = colIndex + c;
        if (![row, col].every(validIndex)) return undefined;
        edits.push({ sheet, row, col, replacement });
      }
    }
  } else {
    const { sheetIndex: sheet, startRow, endRow, startCol, endCol } = command.range;
    if (![sheet, startRow, endRow, startCol, endCol].every(validIndex) || endRow < startRow || endCol < startCol ||
        (endRow - startRow + 1) * (endCol - startCol + 1) > 10_000) return undefined;
    const replacement = command.type === "fill-range" ? command.source : "";
    for (let row = startRow; row <= endRow; row++) {
      for (let col = startCol; col <= endCol; col++) edits.push({ sheet, row, col, replacement });
    }
  }
  return edits;
}

function executeCommand(session: WasmDocument, command: EditorDocumentCommand, layout: Layout): boolean {
  const revision = session.revision;
  switch (command.type) {
    case "set-sheet-columns": return session.setSheetLayout(revision, command.sheetIndex, "columns", command.mode === "fit",layout);
    case "set-sheet-rows": return session.setSheetLayout(revision, command.sheetIndex, "rows", command.mode === "ellipsis",layout);
    case "add-row": return session.insertRow(revision, command.sheetIndex, command.afterRowIndex, layout);
    case "add-column": return session.insertColumn(revision, command.sheetIndex, command.afterColIndex, layout);
    case "add-sheet": return session.appendSheet(revision, layout);
    case "remove-sheet": return session.removeSheet(revision, command.sheetIndex, layout);
    case "save-view": return session.saveView(revision, command.sheetIndex, command.name, command.columns, layout);
    case "rename-sheet": return session.renameSheet(revision, command.sheetIndex, command.name,layout);
    case "update-cell": {
      const { sheetIndex, rowIndex, colIndex } = command.address;
      return session.editCell(revision,sheetIndex,rowIndex,colIndex,command.source,command.mode,layout);
    }
    case "update-modifiers":
    case "toggle-modifier":
    case "set-color":
    case "set-tone": {
      const op=command.type==="update-modifiers"?"replace":command.type==="toggle-modifier"?"toggle":"set";
      const key=command.type==="set-tone"?"tone":command.type==="set-color"||command.type==="toggle-modifier"?command.key:"";
      const value=command.type==="update-modifiers"?command.source:command.type==="set-color"||command.type==="set-tone"?command.value:"";
      if(command.target.scope==="column")return session.editHeader(revision,command.target.sheetIndex,command.target.colIndexes,op,key,value,layout);
      const addresses=command.target.addresses.map(a=>({sheet:a.sheetIndex,row:a.rowIndex,col:a.colIndex}));
      return session.editModifiers(revision,addresses,command.target.scope==="row",op,key,value,layout);
    }
    case "merge-cell": {
      const a=command.address;
      return session.editCell(revision,a.sheetIndex,a.rowIndex,a.colIndex,command.direction==="left"?"<":"^","raw",layout);
    }
    case "update-default": return session.editDefault(revision,command.sheetIndex,command.colIndex,command.source,layout);
    case "update-header": return session.editHeader(revision,command.sheetIndex,[command.colIndex],"header","",command.source,layout);
    case "toggle-column-fit": return session.editHeader(revision,command.sheetIndex,[command.colIndex],"fit","","",layout);
    case "set-column-width": return session.editHeader(revision,command.sheetIndex,[command.colIndex],"width","",command.value??"",layout);
    case "toggle-row-wrap":
    case "set-row-height": {
      const a=command.address;
      return session.editModifiers(revision,[{sheet:a.sheetIndex,row:a.rowIndex,col:a.colIndex}],true,command.type==="toggle-row-wrap"?"wrap":"set","height",command.type==="set-row-height"?command.value??"":"",layout);
    }
    case "fill-range":
    case "clear-range":
    case "paste-matrix": {
      const edits = rangeEdits(command);
      if(edits===undefined)return false;
      if(command.type==="clear-range"&&!command.includeModifiers)return session.editModifiers(revision,edits,false,"clear","","",layout);
      return session.batch(revision, edits, layout, true);
    }
    default: return false;
  }
}

export function createRustCommandBackend(host: WasmHost, options: ParseOptions = {}): RustCommandBackend {
  let session: WasmDocument | undefined;
  let inputs: readonly WasmExternalInput[] = [];
  let calculationOwner = createCalculationOwner();
  let currentSource: string | undefined;
  let computedRevision = -1;
  let computedDocument: WasmDocument | undefined;
  let computedInput: Parameters<ProjectEditorView>[3] | undefined;
  let history: WasmHistory | undefined;
  const disposeDocument = () => {
    closeCalculationOwner(calculationOwner);
    calculationOwner = createCalculationOwner();
    session?.close();
    session = undefined;
    currentSource = undefined;
    inputs = [];
    computedDocument = undefined;
    computedInput = undefined;
    computedRevision = -1;
  };
  const synchronize = (source: string, retainInputs = false): WasmDocument | undefined => {
    if (session && source !== currentSource) {
      if ((!inputs.length || retainInputs) && session.replace(session.revision, source)) currentSource = source;
      else if (retainInputs) return undefined;
      else disposeDocument();
    }
    if (!session) {
      try { session = host.open(source, true, [], options); }
      catch {
        inputs = externalInputs(host, source, cachedOptions({ ...options, readExternalSource: options.readExternalSource ?? rejectExternalSource }));
        if (!inputs.length) return undefined;
        session = host.open(source, false, inputs, options);
      }
      if(!session.detachHistory()){disposeDocument();return undefined;}
      currentSource = source;
    }
    return session;
  };
  const synchronizeComputed = (document: WasmDocument,computed: Parameters<ProjectEditorView>[3]): boolean|undefined => {
    const evaluated = Object.keys(computed).length > 0;
    if (evaluated && (computedDocument !== document || computedRevision !== document.revision || computedInput !== computed)) {
      const values: WasmComputedCell[] = Object.entries(computed).map(([key, value]) => {
        const [sheet, row, col] = key.split(":").map(Number);
        return { sheet: sheet!, row: row!, col: col!, value };
      });
      if (!document.setComputed(document.revision, values)) return undefined;
      computedDocument = document;
      computedRevision = document.revision;
      computedInput = computed;
    }
    return evaluated;
  };
  return {
    dispose() {disposeDocument();history?.close();history=undefined;},
    filterValid: host.filterValid,
    createHistory(limit) {
      try {history?.close();history=host.createHistory(limit);return history;}
      catch {history=undefined;return undefined;}
    },
    tryFormat(source, layout) {
      try {
        const next=host.formatSource(source,layout);
        if(next!==source && session && currentSource===source && inputs.length){
          // Formatting is not an external refresh: keep the exact authorized
          // input snapshot when the source layout alone changes.
          if(!session.replace(session.revision,next))return undefined;
          currentSource=next;
        }
        return next;
      } catch { return undefined; }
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
          if (isCurrent()) return query(document);
          const isolated = host.open(source, !captured.length, captured, options);
          try { return query(isolated); } finally { isolated.close(); }
        };
        return {
          summary,
          materialize: () => isCurrent() ? document.snapshot(revision) : host.parseDocument(source, captured, options),
          ...(!summary.hasExternalSources ? {
            materializeWorkbook: () => createEditorWorkbookFromProjection(
              read(handle => handle.visualMetadata()),
              (sheet, count) => read(handle => {
                const rows: RowNode[] = [];
                for (let start = 0; start < count; start += 1000) rows.push(...handle.window(sheet, start, Math.min(1000, count - start)));
                return rows;
              })
            )
          } : {})
        };
      } catch { disposeDocument(); return undefined; }
      })();
      if(result)checkStrict(result.summary.diagnostics,options);
      return result;
    },
    tryParse(source) {
      let result: ParsedCelloDocument | undefined;
      try { result=synchronize(source)?.snapshot(); }
      catch { disposeDocument(); return undefined; }
      if(result)checkStrict(result.workbook.diagnostics,options);
      return result;
    },
    tryCalculation(source) {
      try {
        const document = synchronize(source);
        if (!document) return undefined;
        const revision = document.revision;
        const captured = inputs;
        const delta = calculationOwner.release && calculationOwner.evaluatedRevision >= 0
          ? document.calculationDelta(calculationOwner.evaluatedRevision, revision) : undefined;
        if (delta) return bindCalculation({ambiguous: false, sheets: [], diagnostics: [], delta}, calculationOwner, revision, () => {
          if (session === document && currentSource === source && document.revision === revision) return document.calculation(revision);
          const isolated = host.open(source, !captured.length, captured, options);
          try { return isolated.calculation(); } finally { isolated.close(); }
        });
        return bindCalculation(document.calculation(), calculationOwner, revision);
      } catch { disposeDocument(); return undefined; }
    },
    tryWorkbook(source) {
      try { return synchronize(source)?.workbook(); }
      catch { disposeDocument(); return undefined; }
    },
    tryProject(source, sheet, rules, computed) {
      try {
        const document = synchronize(source);
        if (!document) return undefined;
        // Only formula results cross this boundary, and only once for a
        // particular revision and evaluation result. Missing results fail
        // atomically (the UI may still be waiting for HyperFormula).
        const evaluated = synchronizeComputed(document,computed);
        if(evaluated===undefined)return undefined;
        return document.projectCollated(sheet, rules, evaluated);
      } catch {
        // Unsupported projection must not destroy the live document/history.
        return undefined;
      }
    },
    tryRender(source,computed,interactive,hosted) {
      try {
        const document=synchronize(source);
        if(!document)return undefined;
        const evaluated=synchronizeComputed(document,computed);
        if(evaluated===undefined)return undefined;
        return document.renderBody(evaluated,interactive?(hosted?"hosted":"standalone"):"static");
      }catch{return undefined;}
    },
    tryVerifiedScalar(source, command, layout) {
      if (command.type !== "update-cell" || !supportsCommand(command) || typeof command.source !== "string" ||
          !["source", "content", "raw"].includes(command.mode)) return undefined;
      try {
        const document = synchronize(source);
        const { sheetIndex, rowIndex, colIndex } = command.address;
        if (!document || !document.edit(document.revision, sheetIndex, rowIndex, colIndex, command.source, layout)) return undefined;
        return currentSource = document.source();
      } catch {
        disposeDocument();
        return undefined;
      }
    },
    tryCommand(source, command, layout) {
      if (!supportsCommand(command)) return undefined;
      try {
        const document = synchronize(source);
        if (!document) return undefined;
        if (command.type === "batch" || (command.type === "update-default" && command.ensureHeader)) {
          // A compound command uses a disposable native transaction. The
          // live revision and the HF graph stay untouched until every leaf
          // has succeeded. No TypeScript workbook reducer runs here.
          if (!parsePersistedEditorCommand(createPersistedEditorCommand(command)).ok) return undefined;
          const pending = command.type === "batch" ? [...command.commands].reverse() : [command];
          const candidate = host.open(source, !inputs.length, inputs, options);
          try {
            candidate.detachHistory();
            let count = 0;
            while (pending.length) {
              if (++count > 1000) return undefined;
              const leaf = pending.pop()!;
              if (leaf.type === "batch") {
                pending.push(...[...leaf.commands].reverse());
                continue;
              }
              const workbook = createEditorWorkbookFromAst(candidate.workbook());
              if (validateEditorLeaf(workbook, leaf,host.filterValid) || !supportsCommand(leaf)) return undefined;
              if (leaf.type === "update-default" && leaf.ensureHeader &&
                  !workbook.sheets[leaf.sheetIndex]?.rows.some(row => row.kind === "header")) {
                if (!candidate.editHeader(candidate.revision,leaf.sheetIndex,[0],"header","","",layout)) return undefined;
              }
              if (!executeCommand(candidate, leaf, layout)) return undefined;
            }
            const result = candidate.source();
            if (!document.replace(document.revision, result)) return undefined;
          } finally { candidate.close(); }
        } else if (!executeCommand(document, command, layout)) return undefined;
        currentSource = document.source();
        return currentSource;
      } catch {
        disposeDocument();
        return undefined;
      }
    }
  };
}
