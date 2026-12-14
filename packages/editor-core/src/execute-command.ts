import { applyWorkbookPatch, createEditorDocument } from "./document.js";
import { updateCellRaw } from "./commands.js";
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
  /** Native commands publish only after the core verifies their postcondition. */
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
      const cached = document.cachedProjection?.();
      const candidate = source === document.source ? document : createEditorDocument(source, options,
        experimentalBackend.tryParse, experimentalBackend.tryDescribe,
        cached && updateCellRaw(cached, command.address, command.source));
      experimentalBackend.onAccepted?.();
      return { ok: true, source, document: candidate };
    }
  }
  const before = document.workbook;
  const validationMessage = command.type === "batch" ? undefined : validateEditorDocumentCommand(before, command);
  if (validationMessage) return { ok: false, reason: "invalid-command", message: validationMessage, document };
  const lockFailure = (nextWorkbook: typeof before): EditorCommandResult | undefined => {
    for (const [index, sheet] of before.sheets.entries()) {
      const next = nextWorkbook.sheets[index];
      if (next && next !== sheet && locked(sheet, index) && structureChanged(sheet, next)) {
        return { ok: false, reason: "invalid-command", message: "Turn off the active table view before inserting rows or columns or changing merges.", document };
      }
    }
  };

  // No reference reducer or whole-document equality oracle is needed once a
  // native command has verified its own intended semantic change.
  if (experimentalBackend && options.sourceLayout && document.summary &&
      !document.summary.hasExternalSources && !document.diagnostics.length &&
      before.sheets.every(sheet => sheet.format.kind === "cello")) {
    try {
      const source = experimentalBackend.tryCommand(document.source, command, options.sourceLayout);
      if (source !== undefined) {
        const candidate = source === document.source ? document : createEditorDocument(
          source, options, experimentalBackend.tryParse, experimentalBackend.tryDescribe);
        if (candidate.summary && !candidate.diagnostics.length) {
          const rejected = lockFailure(candidate.workbook);
          if (rejected) {
            // Restore the retained handle before returning a failed command.
            experimentalBackend.tryDescribe?.(document.source);
            return rejected;
          }
          experimentalBackend.onAccepted?.();
          return { ok: true, source, document: candidate };
        }
      }
    } catch {
      // Only commands not yet represented by the native planner use the
      // temporary cutover path; accepted native mutations never use it.
    }
  }
  if (command.type === "batch") {
    const message = validateEditorDocumentCommand(before, command);
    if (message) return { ok: false, reason: "invalid-command", message, document };
  }
  const nextWorkbook = reduceEditorDocumentCommand(before, command);
  return lockFailure(nextWorkbook) ?? applyWorkbookPatch(document, nextWorkbook, options, experimentalBackend?.tryParse);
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
