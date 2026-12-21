import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { EditorSession } from "../../editor-core/src/session-model.js";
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
  toolbarActions?: React.ReactNode;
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
  toolbarActions,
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
  useEffect(() => (frameDocument ? applyFrameTheme(frameDocument) : undefined), [frameDocument]);
  const embedScript = sandbox.split(/\s+/).includes("allow-scripts");
  const hostControls = !embedScript && !renderSource;

  usePreviewRendering(session, snapshot, debounceMs, embedScript, renderOptions, renderSource, setState);

  useEffect(() => {
    onStateChange?.(publicPreviewState(state));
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
      if (hostControls && frame.contentDocument) {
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
  const projectSheet = currentPreviewProjection(frameDocument, state, session);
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
            actions={toolbarActions}
            document={frameDocument}
            activeSheet={snapshot.activeSheetName}
            tableViews={snapshot.tableViews}
            onViewChange={(name, next) => {
              if (projectSheet && session.isCurrentRevision(state.revision)) session.setSheetTableViewState(name, next);
            }}
            filterValid={(source) => session.filterValid?.(source) ?? false}
            {...(projectSheet ? { projectSheet } : {})}
            onSheetChange={(name) => {
              session.setActiveSheetName(name);
            }}
          />
        </Suspense>
      ) : (
        toolbarActions
      )}
      <iframe className="celloPreviewFrame" onLoad={handleFrameLoad} ref={frameRef} sandbox={sandbox} srcDoc={state.frameHtml} title={iframeTitle} />
    </section>
  );
}

function initializeCustomControls(frame: HTMLIFrameElement): void {
  const root = frame.contentDocument?.querySelector<HTMLElement>(".cello-workbook");
  if (root)
    void Promise.all([import("../../core/src/renderer/table-view-dom.js"), import("../../core/src/renderer/table-view-engine.generated.js")]).then(
      ([{ initializeWorkbookTableViews }, { TABLE_VIEW_ENGINE_WASM }]) => {
        return initializeWorkbookTableViews(root, TABLE_VIEW_ENGINE_WASM);
      }
    );
}

function publicPreviewState(state: PreviewRenderState): CelloPreviewState {
  const { revision, html, status, error, diagnostics } = state;
  return { revision, html, status, ...(error === undefined ? {} : { error }), ...(diagnostics === undefined ? {} : { diagnostics }) };
}
function usePreviewRendering(
  session: EditorSession,
  snapshot: ReturnType<typeof useEditorSession>,
  debounceMs: number,
  embedScript: boolean,
  renderOptions: RenderOptions | undefined,
  renderSource: CelloHtmlPreviewProps["renderSource"],
  setState: React.Dispatch<React.SetStateAction<PreviewRenderState>>
): void {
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
      const renderPromise = renderSource
        ? renderSource(snapshot.source).then((html) => ({ html }))
        : import("./preview-render.js").then(({ renderDefaultPreview }) => renderDefaultPreview(session, snapshot.source, revision, renderOptions, embedScript));
      void renderPromise.then(
        (result) => {
          if (!cancelled && session.isCurrentRevision(revision)) {
            const frameHtml =
              "project" in result && result.project
                ? result.html.replace("data-cello-host-views>", `data-cello-host-views data-cello-preview-revision="${revision}">`)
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
  }, [debounceMs, embedScript, renderOptions, renderSource, session, snapshot.revision, snapshot.source, snapshot.document, setState]);
}

function currentPreviewProjection(frameDocument: Document | null, state: PreviewRenderState, session: EditorSession): ProjectPreviewSheet | undefined {
  const frameRevision = frameDocument?.querySelector("[data-cello-host-views]")?.getAttribute("data-cello-preview-revision");
  return state.status === "ready" && frameRevision === String(state.revision) && session.isCurrentRevision(state.revision) ? state.project : undefined;
}

// Only style the live frame. Export and clipboard use the unmodified HTML.
function applyFrameTheme(frame: Document) {
  const style = frame.createElement("style");
  style.textContent = `
 body {margin:4px}
 html.dark { color-scheme:dark; background:#303234 }
 .dark .cello-workbook { color:#f1eeea }
 .dark :is(td,th) { border-color:#53565b }
 .dark th:not([class*="cello-tone-"]) { background:#393b3e }
 .dark :is(.cello-corner-index,.cello-column-index,.cello-row-index) {color:#c0bfbc}
 .dark :is(td,th)[style*="background:"] {color:#262728}
 `;
  frame.head.append(style);
  const sync = () => {
    frame.documentElement.classList.toggle("dark", getComputedStyle(document.body).colorScheme === "dark");
  };
  sync();
  const observer = new MutationObserver(sync);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  observer.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  return () => {
    observer.disconnect();
    style.remove();
  };
}
