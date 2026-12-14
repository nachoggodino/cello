import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { EditorSession } from "../../editor-core/src/internal.js";
import { computedCellValues } from "../../editor-core/src/evaluation.js";
import type { TableViewProjection } from "../../core/src/shared/table-view-engine.js";
import type { Diagnostic, RenderOptions, ViewColumnRule } from "../../core/src/shared/types.js";
import { synchronizePreviewSheet } from "./previewDom.js";
import { useEditorSession } from "./useEditorSession.js";

const PreviewToolbar = lazy(async () => ({ default: (await import("./components/previewToolbar.js")).PreviewToolbar }));

export type CelloPreviewStatus = "idle" | "rendering" | "ready" | "error";

export interface CelloPreviewState {
  revision: number;
  html: string;
  status: CelloPreviewStatus;
  error?: string;
  diagnostics?: readonly Diagnostic[];
}

export interface CelloHtmlPreviewProps {
  session: EditorSession;
  className?: string;
  debounceMs?: number;
  iframeTitle?: string;
  sandbox?: string;
  renderOptions?: RenderOptions;
  renderSource?: (source: string) => Promise<string>;
  onFrameLoad?: (frame: HTMLIFrameElement) => void;
  onStateChange?: (state: CelloPreviewState) => void;
}

type ProjectPreviewSheet = (sheet: number, rules: readonly ViewColumnRule[]) => TableViewProjection | undefined;
interface PreviewRenderState extends CelloPreviewState {
  frameHtml: string;
  project?: ProjectPreviewSheet;
}

const initialState: PreviewRenderState = {
  revision: -1,
  html: "",
  frameHtml: "",
  status: "idle"
};

/** A read-only HTML view that never publishes output from a stale source revision. */
export function CelloHtmlPreview({
  session,
  className,
  debounceMs = 0,
  iframeTitle = "Cello HTML preview",
  sandbox = "allow-same-origin",
  renderOptions,
  renderSource,
  onFrameLoad,
  onStateChange
}: CelloHtmlPreviewProps) {
  const snapshot = useEditorSession(session);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState<PreviewRenderState>(initialState);
  const [frameDocument, setFrameDocument] = useState<Document | null>(null);
  const embedScript = sandbox.split(/\s+/).includes("allow-scripts");
  const hostControls = !embedScript && !renderSource;

  useEffect(() => {
    let cancelled = false;
    const revision = snapshot.revision;
    const timeout = window.setTimeout(() => {
      setState((current) => ({
        revision,
        html: current.html,
        frameHtml: current.frameHtml,
        status: "rendering"
      }));
      const renderPromise = renderSource ? renderSource(snapshot.source).then((html) => ({ html })) : renderDefaultPreview(session, snapshot.source, revision, renderOptions, embedScript);
      void renderPromise.then(
        (result) => {
          if (!cancelled && session.isCurrentRevision(revision)) {
            const frameHtml = "project" in result && result.project
              ? result.html.replace('data-cello-host-views>', 'data-cello-host-views data-cello-preview-revision="' + revision + '">')
              : result.html;
            setState({ revision, ...result, frameHtml, status: "ready" });
          }
        },
        (error: unknown) => {
          if (!cancelled && session.isCurrentRevision(revision)) {
            setState((current) => ({
              ...current,
              revision,
              status: "error",
              error: error instanceof Error ? error.message : String(error)
            }));
          }
        }
      );
    }, debounceMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [debounceMs, embedScript, renderOptions, renderSource, session, snapshot.revision, snapshot.source, snapshot.document]);

  useEffect(() => {
    const { frameHtml: _frameHtml, project: _project, ...publicState } = state;
    onStateChange?.(publicState);
  }, [onStateChange, state]);

  const synchronizeSheet = useCallback(() => {
    const document = frameRef.current?.contentDocument;
    if (document) {
      synchronizePreviewSheet(document, snapshot.activeSheetName, (sheetName) => {
        session.setActiveSheetName(sheetName);
      });
    }
  }, [session, snapshot.activeSheetName]);
  const handleFrameLoad = useCallback(() => {
    const frame = frameRef.current;
    if (frame) {
      if (hostControls) {
        setFrameDocument(frame.contentDocument);
      } else {
        synchronizeSheet();
        if (!embedScript && renderSource) initializeCustomControls(frame);
      }
      onFrameLoad?.(frame);
    }
  }, [embedScript, hostControls, onFrameLoad, renderSource, synchronizeSheet]);

  useEffect(() => {
    if (!hostControls) synchronizeSheet();
  }, [hostControls, state.html, synchronizeSheet]);

  // Bind the projection to the exact rendered frame, not just the current
  // editor snapshot. A late iframe load must never project a newer workbook
  // over older DOM rows. The revision marker is local to the hosted iframe.
  const frameRevision = frameDocument?.querySelector("[data-cello-host-views]")?.getAttribute("data-cello-preview-revision");
  const projectSheet = state.status === "ready" && frameRevision === String(state.revision) && session.isCurrentRevision(state.revision)
    ? state.project
    : undefined;
  const shellClassName = ["celloHtmlPreview", className].filter(Boolean).join(" ");
  return (
    <section className={shellClassName} data-preview-status={state.status} data-revision={state.revision}>
      {state.error ? (
        <div className="celloPreviewError" role="alert">
          {state.error}
        </div>
      ) : null}
      {hostControls && frameDocument ? (
        <Suspense fallback={null}>
          <PreviewToolbar
            document={frameDocument}
            activeSheet={snapshot.activeSheetName}
            {...(projectSheet ? { projectSheet } : {})}
            onSheetChange={(name) => {
              session.setActiveSheetName(name);
            }}
          />
        </Suspense>
      ) : null}
      <iframe className="celloPreviewFrame" onLoad={handleFrameLoad} ref={frameRef} sandbox={sandbox} srcDoc={state.frameHtml} title={iframeTitle} />
    </section>
  );
}

function initializeCustomControls(frame: HTMLIFrameElement): void {
  const root = frame.contentDocument?.querySelector<HTMLElement>(".cello-workbook");
  if (root)
    void import("../../core/src/renderer/table-view-dom.js").then(({ initializeWorkbookTableViews }) => {
      initializeWorkbookTableViews(root);
    });
}

async function renderDefaultPreview(session: EditorSession, source: string, revision: number, renderOptions: RenderOptions | undefined, embedScript: boolean) {
  const { renderWorkbookHtml, renderOwnedWorkbookHtml } = await import("../../core/src/renderer/render.js");
  const sessionOptions = session.getDocumentOptions();
  const retained = renderOptions?.strict !== true && renderOptions?.baseDir === undefined && renderOptions?.readExternalSource === undefined;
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
  const ast = retained ? session.getSemanticWorkbook?.(revision) : undefined;
  const result = ast
    ? await renderOwnedWorkbookHtml(ast, options, embedScript, (workbook, interactive, hosted) => {
      if (!session.isCurrentRevision(revision)) return undefined;
      const computed = computedCellValues(workbook);
      const html = session.renderBody?.(source, computed, interactive, hosted);
      if (html !== undefined && hosted && renderOptions?.evaluate !== false && session.projectView) {
        project = (sheet, rules) => session.isCurrentRevision(revision)
          ? session.projectView?.(source, sheet, rules, computed)
          : undefined;
      }
      return html;
    })
    : await renderWorkbookHtml(source, options, embedScript);
  return { ...result, ...(project ? { project } : {}) };
}
