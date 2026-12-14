import type { EditorSession } from "../../editor-core/src/internal.js";
import type { RenderOptions, ViewColumnRule } from "../../core/src/shared/types.js";
import type { TableViewProjection } from "../../core/src/shared/table-view-engine.js";
type ProjectPreviewSheet = (sheet: number, rules: readonly ViewColumnRule[]) => TableViewProjection | undefined;

export async function renderDefaultPreview(session: EditorSession, source: string, revision: number, renderOptions: RenderOptions | undefined, embedScript: boolean) {
  const { renderWorkbookHtml, renderOwnedWorkbookHtml } = await import("../../core/src/renderer/render.js");
  const sessionOptions = session.getDocumentOptions();
  const native = session.getSnapshot().document.summary !== undefined;
  if (native && ((renderOptions?.baseDir !== undefined && renderOptions.baseDir !== sessionOptions.baseDir) ||
      (renderOptions?.readExternalSource !== undefined && renderOptions.readExternalSource !== sessionOptions.readExternalSource))) {
    throw new Error("Configure external sources on the native editor session.");
  }
  const retained = native || (renderOptions?.strict !== true && renderOptions?.baseDir === undefined && renderOptions?.readExternalSource === undefined);
  let project: ProjectPreviewSheet | undefined;
  const options = {
    ...(sessionOptions.baseDir === undefined ? {} : { baseDir: sessionOptions.baseDir }),
    ...(sessionOptions.readExternalSource === undefined ? {} : { readExternalSource: sessionOptions.readExternalSource }),
    ...(sessionOptions.strict === undefined ? {} : { strict: sessionOptions.strict }),
    ...renderOptions,
    interactive: true
  };
  if (retained) {
    const { renderRetainedEditorHtml } = await import("../../editor-core/src/session-render.js");
    const result = await renderRetainedEditorHtml(session, source, revision, options, embedScript, (computed, hosted) => {
      if (hosted && session.projectView) {
        project = (sheet, rules) => session.isCurrentRevision(revision) ? session.projectView?.(source, sheet, rules, computed) : undefined;
      }
    });
    if (result) return { ...result, ...(project ? { project } : {}) };
  }
  if (native) throw new Error("Native render unavailable.");
  const ast = retained ? session.getSemanticWorkbook?.(revision) : undefined;
  return ast
    ? renderOwnedWorkbookHtml(ast, options, embedScript)
    : renderWorkbookHtml(source, options, embedScript);
}
