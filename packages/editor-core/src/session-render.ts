import type { RenderOptions } from "../../core/src/shared/types.js";
import { wrapWorkbookHtml } from "../../core/src/renderer/render.js";
import type { ComputedCellValues } from "./model.js";
import { evaluateSemanticWorkbook } from "./evaluation.js";
import type { EditorSession } from "./session-model.js";

/** Render a retained revision without a second semantic AST or evaluation. */
export async function renderRetainedEditorHtml(
  session: EditorSession, source: string, revision: number, options: RenderOptions, embedScript: boolean,
  onComputed?: (values: ComputedCellValues, hosted: boolean) => void
) {
  if (options.strict === true) return undefined;
  const document = session.getSnapshot().document;
  const interactive = options.interactive !== false;
  const hosted = interactive && !embedScript;
  if (options.evaluate === false) {
    const body = session.renderBody?.(source, {}, interactive, hosted);
    if (body === undefined) return undefined;
    return { html: await wrapWorkbookHtml(body, options, embedScript), diagnostics: document.diagnostics };
  }
  const evaluation = session.getSemanticEvaluation?.(revision, evaluateSemanticWorkbook);
  if (!evaluation) return undefined;
  const { values, diagnostics, ambiguous } = await evaluation;
  if (!session.isCurrentRevision(revision) || session.getSnapshot().document !== document) {
    throw new Error("Stale workbook revision.");
  }
  if (ambiguous) throw new Error("Cannot render a workbook with ambiguous sheet or alias identities.");
  const body = session.renderBody?.(source, values, interactive, hosted);
  if (body === undefined) return undefined;
  onComputed?.(values, hosted);
  return { html: await wrapWorkbookHtml(body, options, embedScript), diagnostics };
}
