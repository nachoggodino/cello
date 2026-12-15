import { createNativeDocument } from "./document-projection.js";
import type { EditorDocumentCommand } from "./document-command-model.js";
import type { RustCommandBackend } from "./rust-backend.js";
import type { CellAddress, EditorCommandResult, EditorDocument, EditorSheet, EditorWorkbook } from "./model.js";
import type { CreateEditorWorkbookOptions } from "./options.js";
import { getVisibleColumnCount } from "./selectors.js";
import { isMergeToken } from "./source.js";
import { validateEditorLeaf } from "./validate-leaf.js";

export function executeNativeCommand(document:EditorDocument,command:EditorDocumentCommand,options:CreateEditorWorkbookOptions,locked:(sheet:EditorSheet,index:number)=>boolean,backend:RustCommandBackend & {onAccepted?():void}):EditorCommandResult{
  // Rust proves that only the addressed unstyled scalar changes. The host can
  // publish metadata plus a local UI delta without loading either full AST.
  if (document.summary && !document.diagnostics.length &&
      options.sourceLayout && command.type === "update-cell" && backend?.tryVerifiedScalar) {
    const source = backend.tryVerifiedScalar(document.source, command, options.sourceLayout);
    if (source !== undefined) {
      const cached = document.cachedProjection?.();
      const candidate = source === document.source ? document : createNativeDocument(source, options, backend.tryDescribe,
        cached && applyVerifiedScalarProjection(cached, command.address, command.source));
      backend.onAccepted?.();
      return { ok: true, source, document: candidate };
    }
  }
  const before = document.workbook;
  const validate = () => validateEditorLeaf(before, command,backend.filterValid);
  let candidate: EditorDocument | undefined;
  // A verified native result needs no reference reducer. Compound commands
  // validate their leaves against successive native revisions instead.
  if (backend && options.sourceLayout && document.summary &&
      (command.type === "batch" || !validate())) {
    try {
      const source = backend.tryCommand(document.source, command, options.sourceLayout);
      if (source !== undefined) {
        const next = source === document.source ? document : createNativeDocument(source, options, backend.tryDescribe);
        if (next.summary) candidate = next;
        else backend.tryDescribe?.(document.source, true);
      }
    } catch { backend.tryDescribe?.(document.source, true); }
  }
  if (!candidate) {
    // A native rejection is final; never run the reference reducer against
    // a retained revision, even for compound or malformed commands.
    const message = command.type === "batch" ? undefined : validate();
    if (message) return { ok: false, reason: "invalid-command", message, document };
    return { ok: false, reason: "unsupported-source-region", message: "The native engine rejected this command.", document };
  }
  for (const [index,sheet] of before.sheets.entries()){
    const next=candidate.workbook.sheets[index];
    if(next && next!==sheet && locked(sheet,index) && structureChanged(sheet,next)){
      backend.tryDescribe(document.source,true);
      return {ok:false,reason:"invalid-command",message:"Turn off the active table view before inserting rows or columns or changing merges.",document};
    }
  }
  backend.onAccepted?.();
  return {ok:true,source:candidate.source,document:candidate};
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
