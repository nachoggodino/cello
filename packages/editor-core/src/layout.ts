import { formatSource } from "../../core/src/internal.js";
import type { CelloSourceLayout } from "../../core/src/internal.js";
import { createEditorDocument } from "./document.js";
import type { ParseEditorDocument, DescribeEditorDocument } from "./document.js";
import { persistedWorkbooksEqual } from "./equality.js";
import type { EditorCommandResult, EditorDocument } from "./model.js";
import type { CreateEditorWorkbookOptions } from "./options.js";

/** Formats every recognized native table block and verifies semantic preservation. */
export function formatEditorDocument(
  document: EditorDocument,
  layout: CelloSourceLayout,
  options: CreateEditorWorkbookOptions = {},
  experimentalFormatter?: (source: string, layout: CelloSourceLayout) => string | undefined,
  backend?: ParseEditorDocument,
  verified?: DescribeEditorDocument
): EditorCommandResult {
  const formatted = experimentalFormatter?.(document.source, layout);
  const nextSource = formatted ?? (verified ? document.source : formatSource(document.source, { layout }));
  const nextDocument = nextSource === document.source ? document : createEditorDocument(nextSource, options, backend, verified);
  if (verified ? formatted === undefined : !persistedWorkbooksEqual(nextDocument.workbook, document.workbook)) {
    return {
      ok: false,
      reason: "postcondition-failed",
      message: "Formatting changed workbook semantics, so the source change was discarded.",
      document
    };
  }
  return { ok: true, source: nextSource, document: nextDocument };
}
