import type { RenderOptions } from "../../core/src/shared/types.js";
import { checkStrict } from "../../core/src/shared/types.js";
import { wrapWorkbookHtml } from "../../core/src/renderer/shell.js";
import type { ComputedCellValues } from "./model.js";
import { evaluateNativeSemanticWorkbook } from "./semantic-evaluation.js";
import type { EditorSession } from "./session-model.js";

/** Render a retained revision without a second semantic AST or evaluation. */
export async function renderRetainedEditorHtml(
  session: EditorSession,
  source: string,
  revision: number,
  options: RenderOptions,
  embedScript: boolean,
  onComputed?: (values: ComputedCellValues, hosted: boolean) => void
) {
  const document = session.getSnapshot().document;
  if (!document.summary) throw new Error("Native session required.");
  checkStrict(document.diagnostics, options);
  if (options.evaluate === false) {
    return await renderProjection(session, source, {}, options, embedScript, document.diagnostics, onComputed);
  }
  const evaluation = session.getSemanticEvaluation?.(revision, evaluateNativeSemanticWorkbook);
  if (!evaluation) throw new Error("Native render unavailable.");
  const { values, diagnostics, ambiguous } = await evaluation;
  if (!session.isCurrentRevision(revision) || session.getSnapshot().document !== document) {
    throw new Error("Stale workbook revision.");
  }
  if (ambiguous) throw new Error("Cannot render a workbook with ambiguous sheet or alias identities.");
  return await renderProjection(session, source, values, options, embedScript, diagnostics, onComputed);
}

async function renderProjection(
  session: EditorSession,
  source: string,
  values: ComputedCellValues,
  options: RenderOptions,
  embedScript: boolean,
  diagnostics: readonly import("../../core/src/shared/types.js").Diagnostic[],
  onComputed?: (values: ComputedCellValues, hosted: boolean) => void
) {
  const interactive = options.interactive !== false;
  const hosted = interactive && !embedScript;
  const body = session.renderBody?.(source, values, interactive, hosted);
  if (body === undefined) throw new Error("Native render unavailable.");
  onComputed?.(values, hosted);
  return { html: await wrapWorkbookHtml(body, options, embedScript), diagnostics };
}
