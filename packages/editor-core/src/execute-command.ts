import { applyWorkbookPatch, createEditorDocument, verifiedScalarProjection } from "./document.js";
import { persistedWorkbooksEqual } from "./equality.js";
import type { CelloSourceLayout, WorkbookAst, ViewColumnRule } from "../../core/src/internal.js";
import type { CalculationInput } from "../../core/src/evaluator/calculation.js";
import type { DescribeEditorDocument, ParseEditorDocument } from "./document.js";
import type { TableViewProjection } from "../../core/src/shared/table-view-engine.js";
import type { ComputedCellValues } from "./model.js";
export type ProjectEditorView = (source: string, sheet: number, rules: readonly ViewColumnRule[], computed: ComputedCellValues) => TableViewProjection | undefined;

import type { EditorHistoryRecording, EditorSessionMode } from "./session-model.js";
export interface EditorHistoryBackend {
  record(before: string, after: string, mode: EditorSessionMode, recording?: EditorHistoryRecording, group?: string): boolean;
  travel(source: string, mode: EditorSessionMode, redo: boolean): string | undefined;
  depth(mode: EditorSessionMode): { undoDepth: number; redoDepth: number };
  clear(): void;
  close(): void;
}

export type RenderEditorBody = (source: string, computed: ComputedCellValues, interactive: boolean, hosted: boolean) => string | undefined;

export interface ExperimentalCommandBackend {
  /** Trusted native scalar mutation with its own semantic postcondition. Returns only source. */
  tryVerifiedScalar?(source: string, command: EditorDocumentCommand, layout: CelloSourceLayout): string | undefined;
  tryCommand(source: string, command: EditorDocumentCommand, layout: CelloSourceLayout): string | undefined;
  tryParse?: ParseEditorDocument;
  tryDescribe?: DescribeEditorDocument;
  tryFormat?(source: string, layout: CelloSourceLayout): string | undefined;
  tryWorkbook?(source: string): WorkbookAst | undefined;
  tryCalculation?(source: string): CalculationInput | undefined;
  tryProject?: ProjectEditorView;
  tryRender?: RenderEditorBody;
  createHistory?(limit: number): EditorHistoryBackend | undefined;
  onAccepted?(): void;
}
import { reduceEditorDocumentCommand } from "./document-command-reducer.js";
import type { EditorDocumentCommand } from "./document-command-model.js";
import { getVisibleColumnCount } from "./selectors.js";
import { isMergeToken } from "./source.js";
import type { EditorCommandResult, EditorDocument, EditorSheet } from "./model.js";
import type { CreateEditorWorkbookOptions } from "./options.js";
import { validateEditorDocumentCommand } from "./validate-command.js";

/** Executes an in-memory editor command against source and verifies its semantic postcondition. */
export function executeEditorCommand(document: EditorDocument, command: EditorDocumentCommand, options: CreateEditorWorkbookOptions = {}): EditorCommandResult {
  return executeWithViewLocks(document, command, options, () => false);
}

/** Check the proposed structure once, including range edits and batches. */
export function executeWithViewLocks(
  document: EditorDocument,
  command: EditorDocumentCommand,
  options: CreateEditorWorkbookOptions,
  locked: (sheet: EditorSheet, index: number) => boolean,
  experimentalBackend?: ExperimentalCommandBackend
): EditorCommandResult {
  // Rust proves that only the addressed unstyled scalar changes. The host can
  // publish metadata plus a local UI delta without loading either full AST.
  if (document.summary && !document.summary.hasExternalSources && !document.diagnostics.length &&
      options.sourceLayout && command.type === "update-cell" && experimentalBackend?.tryVerifiedScalar) {
    const source = experimentalBackend.tryVerifiedScalar(document.source, command, options.sourceLayout);
    if (source !== undefined) {
      const { sheetIndex, rowIndex, colIndex } = command.address;
      const candidate = source === document.source ? document : createEditorDocument(source, options,
        experimentalBackend.tryParse, experimentalBackend.tryDescribe,
        verifiedScalarProjection(document, sheetIndex, rowIndex, colIndex, command.source));
      experimentalBackend.onAccepted?.();
      return { ok: true, source, document: candidate };
    }
  }
  const validationMessage = validateEditorDocumentCommand(document.workbook, command);
  if (validationMessage) {
    return {
      ok: false,
      reason: "invalid-command",
      message: validationMessage,
      document
    };
  }
  const nativeEligible = options.sourceLayout !== undefined && options.strict !== true && options.anonymousSheetName === undefined &&
    document.diagnostics.length === 0 &&
    document.sourceMap.sheets.every((sheet) => sheet.editable && sheet.format.kind === "cello" && sheet.externalSources.length === 0);
  const nextWorkbook = reduceEditorDocumentCommand(document.workbook, command);
  for (const [index, sheet] of document.workbook.sheets.entries()) {
    const next = nextWorkbook.sheets[index];
    if (next && next !== sheet && locked(sheet, index) && structureChanged(sheet, next)) {
      return { ok: false, reason: "invalid-command", message: "Turn off the active table view before inserting rows or columns or changing merges.", document };
    }
  }
  // Complex native mutations still use the reference semantic oracle until
  // their cutover contracts have been validated independently.
  if (experimentalBackend && options.sourceLayout && nativeEligible) {
    try {
      const source = experimentalBackend.tryCommand(document.source, command, options.sourceLayout);
      if (source !== undefined) {
        const candidate = createEditorDocument(source, options, experimentalBackend.tryParse);
        if (candidate.diagnostics.length === 0 && persistedWorkbooksEqual(candidate.workbook, nextWorkbook)) {
          experimentalBackend.onAccepted?.();
          return { ok: true, source, document: candidate };
        }
      }
    } catch {
      // The reference backend remains the fallback for unsupported input or failed postconditions.
    }
  }
  return applyWorkbookPatch(document, nextWorkbook, options, experimentalBackend?.tryParse);
}

function structureChanged(before: EditorSheet, after: EditorSheet): boolean {
  if (before.rows.length !== after.rows.length || getVisibleColumnCount(before) !== getVisibleColumnCount(after)) return true;
  return after.rows.some((row, index) => {
    const original = before.rows[index];
    if (!original || original.kind !== row.kind) return true;
    if (original === row || before.format.kind !== "cello") return false;
    return row.cells.some((cell, col) => {
      const previous = original.cells[col]?.raw ?? "";
      return previous !== cell.raw && (isMergeToken(previous) || isMergeToken(cell.raw.trim()));
    });
  });
}
