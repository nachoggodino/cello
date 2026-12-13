import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { EditorSession } from "../../editor-core/src/internal.js";
import { computedCellValues } from "../../editor-core/src/evaluation.js";
import type { Diagnostic, RenderOptions } from "../../core/src/shared/types.js";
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

const initialState: CelloPreviewState = {
  revision: -1,
  html: "",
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
  const [state, setState] = useState<CelloPreviewState>(initialState);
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
        status: "rendering"
      }));
      const renderPromise = renderSource ? renderSource(snapshot.source).then((html) => ({ html })) : renderDefaultPreview(session, snapshot.source, revision, renderOptions, embedScript);
      void renderPromise.then(
        (result) => {
          if (!cancelled && session.isCurrentRevision(revision)) {
            setState({ revision, ...result, status: "ready" });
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
    onStateChange?.(state);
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
            onSheetChange={(name) => {
              session.setActiveSheetName(name);
            }}
          />
        </Suspense>
      ) : null}
      <iframe className="celloPreviewFrame" onLoad={handleFrameLoad} ref={frameRef} sandbox={sandbox} srcDoc={state.html} title={iframeTitle} />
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
  const { renderWorkbookHtml } = await import("../../core/src/renderer/render.js");
  const sessionOptions = session.getDocumentOptions();
  const ast = renderOptions?.strict !== true && renderOptions?.baseDir === undefined && renderOptions?.readExternalSource === undefined
    ? session.getSemanticWorkbook?.(revision)
    : undefined;
  return renderWorkbookHtml(
    ast ?? source,
    {
      ...(sessionOptions.baseDir === undefined ? {} : { baseDir: sessionOptions.baseDir }),
      ...(sessionOptions.readExternalSource === undefined ? {} : { readExternalSource: sessionOptions.readExternalSource }),
      ...(sessionOptions.strict === undefined ? {} : { strict: sessionOptions.strict }),
      ...renderOptions,
      interactive: true
    },
    embedScript,
    ast ? (workbook,interactive,hosted) => session.isCurrentRevision(revision)
      ?session.renderBody?.(source,computedCellValues(workbook),interactive,hosted):undefined : undefined
  );
}
