import type { EditorSession } from "../../editor-core/src/internal.js";
import type { RenderOptions, ViewColumnRule } from "../../core/src/shared/types.js";
import type { TableViewProjection } from "../../core/src/shared/table-view-engine.js";
type ProjectPreviewSheet = (sheet: number, rules: readonly ViewColumnRule[]) => TableViewProjection | undefined;

export async function renderDefaultPreview(session: EditorSession, source: string, revision: number, renderOptions: RenderOptions | undefined, embedScript: boolean) {
  const options = previewOptions(session, renderOptions);
  let project: ProjectPreviewSheet | undefined;
  const { renderRetainedEditorHtml } = await import("../../editor-core/src/session-render.js");
  const result = await renderRetainedEditorHtml(session, source, revision, options, embedScript, (computed, hosted) => {
    if (hosted && session.projectView) {
      project = (sheet, rules) => (session.isCurrentRevision(revision) ? session.projectView?.(source, sheet, rules, computed) : undefined);
    }
  });
  return { ...result, ...(project ? { project } : {}) };
}

function previewOptions(session: EditorSession, renderOptions: RenderOptions | undefined): RenderOptions {
  const sessionOptions = session.getDocumentOptions();
  if (
    (renderOptions?.baseDir !== undefined && renderOptions.baseDir !== sessionOptions.baseDir) ||
    (renderOptions?.readExternalSource !== undefined && renderOptions.readExternalSource !== sessionOptions.readExternalSource)
  ) {
    throw new Error("Configure external sources on the native editor session.");
  }
  return {
    ...(sessionOptions.baseDir === undefined ? {} : { baseDir: sessionOptions.baseDir }),
    ...(sessionOptions.readExternalSource === undefined ? {} : { readExternalSource: sessionOptions.readExternalSource }),
    ...(sessionOptions.strict === undefined ? {} : { strict: sessionOptions.strict }),
    ...renderOptions,
    interactive: true
  };
}
