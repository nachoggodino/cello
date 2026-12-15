import { createNativeDocument } from "./document-projection.js";
import type { EditorDocumentCommand } from "./document-command-model.js";
import type { RustCommandBackend } from "./rust-backend.js";
import type { CellAddress, EditorCommandResult, EditorDocument, EditorSheet, EditorWorkbook } from "./model.js";
import type { CreateEditorWorkbookOptions } from "./options.js";
import { getVisibleColumnCount } from "./selectors.js";
import { hasEditorVerticalMerges } from "./table-view.js";

export function executeNativeCommand(
  document: EditorDocument,
  command: EditorDocumentCommand,
  options: CreateEditorWorkbookOptions,
  locked: (sheetName: string) => boolean,
  backend: RustCommandBackend & { onAccepted?(): void }
): EditorCommandResult {
  // Rust proves that only the addressed unstyled scalar changes. The host can
  // publish metadata plus a local UI delta without loading either full AST.
  if (document.summary && !document.diagnostics.length && options.sourceLayout && command.type === "update-cell" && backend?.tryVerifiedScalar) {
    const source = backend.tryVerifiedScalar(document.source, command, options.sourceLayout);
    if (source !== undefined) {
      const cached = document.cachedProjection?.();
      const candidate =
        source === document.source
          ? document
          : createNativeDocument(source, options, backend.tryDescribe, cached && applyVerifiedScalarProjection(cached, command.address, command.source));
      backend.onAccepted?.();
      return { ok: true, source, document: candidate };
    }
  }
  let candidate: EditorDocument | undefined;
  if (options.sourceLayout && document.summary) {
    try {
      const source = backend.tryCommand(document.source, command, options.sourceLayout);
      if (source !== undefined) {
        candidate = source === document.source ? document : createNativeDocument(source, options, backend.tryDescribe);
      }
    } catch {
      backend.tryDescribe(document.source, true);
    }
  }
  if (!candidate) {
    const failure = backend.commandFailure();
    return { ok: false, reason: failure?.reason ?? "unsupported-source-region", message: failure?.message ?? "The native engine rejected this command.", document };
  }
  // The host alone owns active UI view state. The native engine owns all
  // document validation; the projection is loaded only for this UI policy.
  const lockedNames = document.summary?.sheets.filter((sheet) => locked(sheet.name)) ?? [];
  for (const { name } of lockedNames) {
    const index = document.workbook.sheets.findIndex((sheet) => sheet.name === name);
    const sheet = document.workbook.sheets[index];
    if (!sheet || hasEditorVerticalMerges(sheet)) continue;
    const next = candidate.workbook.sheets[index];
    if (next && next !== sheet && structureChanged(sheet, next)) {
      backend.tryDescribe(document.source, true);
      return { ok: false, reason: "invalid-command", message: "Turn off the active table view before inserting rows or columns or changing merges.", document };
    }
  }
  backend.onAccepted?.();
  return { ok: true, source: candidate.source, document: candidate };
}

function structureChanged(before: EditorSheet, after: EditorSheet): boolean {
  if (before.rows.length !== after.rows.length || getVisibleColumnCount(before) !== getVisibleColumnCount(after)) return true;
  return after.rows.some((row, index) => {
    const original = before.rows[index];
    if (!original || original.kind !== row.kind) return true;
    if (original === row || before.format.kind !== "cello") return false;
    return row.cells.some((cell, col) => {
      const previous = original.cells[col];
      const a = previous?.span;
      const b = cell.span;
      return a?.hidden !== b?.hidden || a?.colspan !== b?.colspan || a?.rowspan !== b?.rowspan || (b?.hidden === true && previous?.raw !== cell.raw);
    });
  });
}

/** Presentation-only cache update, after Rust has verified an existing scalar edit.
 * Never creates rows, columns, modifiers or document source. */
function applyVerifiedScalarProjection(workbook: EditorWorkbook, address: CellAddress, raw: string): EditorWorkbook | undefined {
  const { sheetIndex, rowIndex, colIndex } = address;
  const sheet = workbook.sheets[sheetIndex];
  const row = sheet?.rows[rowIndex];
  const cell = row?.cells[colIndex];
  if (!sheet || !row || !cell) return undefined;
  const cells = [...row.cells];
  cells[colIndex] = { ...cell, raw };
  const rows = [...sheet.rows];
  rows[rowIndex] = { ...row, cells };
  const sheets = [...workbook.sheets];
  sheets[sheetIndex] = { ...sheet, rows };
  return { ...workbook, sheets };
}
