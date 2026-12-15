import { useCallback, useId, useState } from "react";
import { useClipboardStatus } from "./useClipboardStatus.js";
import { useEditorSession } from "./useEditorSession.js";
import { DiagnosticsBar, downloadSource, getWorkbenchDiagnostics, PreviewPane, SourcePane, useDownloadWorkbook } from "./workbenchPanes.js";
import type { CelloPreviewState } from "./CelloHtmlPreview.js";
import { WorkbenchIcon } from "./workbenchIcons.js";
import { useResizableSplit } from "./useResizableSplit.js";
import type { KeyboardEvent } from "react";
import type { EditorSession } from "../../editor-core/src/session-model.js";
import type { CelloHtmlPreviewProps } from "./CelloHtmlPreview.js";
import type { CelloSourceEditorProps } from "./CelloSourceEditor.js";
import { CelloVisualEditor } from "./CelloVisualEditor.js";
import type { SessionCelloVisualEditorProps } from "./types.js";

export type CelloWorkbenchView = "source" | "split" | "preview" | "visual";

export interface CelloWorkbenchProps {
  session: EditorSession;
  activeView?: CelloWorkbenchView;
  defaultActiveView?: CelloWorkbenchView;
  views?: readonly CelloWorkbenchView[];
  labels?: Partial<Record<CelloWorkbenchView, string>>;
  className?: string;
  fileName?: string;
  sourceEditorProps?: Omit<CelloSourceEditorProps, "session">;
  visualEditorProps?: Omit<SessionCelloVisualEditorProps, "session">;
  htmlPreviewProps?: Omit<CelloHtmlPreviewProps, "session">;
  onActiveViewChange?: (view: CelloWorkbenchView) => void;
}

const defaultViews: readonly [CelloWorkbenchView, ...CelloWorkbenchView[]] = ["source", "split", "preview", "visual"];
const defaultLabels: Record<CelloWorkbenchView, string> = {
  source: "Source",
  split: "Source + Preview",
  visual: "Visual editor",
  preview: "Preview"
};

/** Shared shell for all four session-backed views. */
export function CelloWorkbench({
  session,
  activeView,
  defaultActiveView = "source",
  views = defaultViews,
  labels,
  className,
  fileName = "workbook.cel",
  sourceEditorProps,
  visualEditorProps,
  htmlPreviewProps,
  onActiveViewChange
}: CelloWorkbenchProps) {
  const id = useId();
  const snapshot = useEditorSession(session);
  const [previewState, setPreviewState] = useState<CelloPreviewState>({ revision: -1, html: "", status: "idle" });
  const { actionMessage, copiedTarget, copyPayload, copyText, setActionMessage } = useClipboardStatus();
  const { canDownload, downloadHtml } = useDownloadWorkbook(session, snapshot.revision, previewState, setActionMessage, fileName);
  const hostOnPreviewStateChange = htmlPreviewProps?.onStateChange;
  const onPreviewStateChange = useCallback(
    (state: CelloPreviewState) => {
      setPreviewState(state);
      hostOnPreviewStateChange?.(state);
    },
    [hostOnPreviewStateChange]
  );
  const diagnostics = previewState.revision === snapshot.revision ? getWorkbenchDiagnostics(snapshot.document.diagnostics, previewState) : snapshot.document.diagnostics;
  const { editorBasis, onDividerKeyDown, onDividerPointerDown, onDividerPointerMove, splitPane, stopDrag } = useResizableSplit();
  const availableViews = normalizeViews(views);
  const [internalView, setInternalView] = useState(defaultActiveView);
  const selectedView = availableViews.includes(activeView ?? internalView) ? (activeView ?? internalView) : availableViews[0];

  const selectView = (view: CelloWorkbenchView) => {
    if (activeView === undefined) {
      setInternalView(view);
    }
    onActiveViewChange?.(view);
  };

  const requestSourceView = () => {
    selectView("source");
    visualEditorProps?.onRequestSourceView?.();
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, view: CelloWorkbenchView) => {
    const offset = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (offset === 0) {
      return;
    }
    event.preventDefault();
    const currentIndex = availableViews.indexOf(view);
    const nextIndex = (currentIndex + offset + availableViews.length) % availableViews.length;
    const nextView = availableViews[nextIndex] ?? availableViews[0];
    selectView(nextView);
    document.getElementById(`${id}-tab-${nextView}`)?.focus();
  };

  const shellClassName = ["celloWorkbench", className].filter(Boolean).join(" ");
  return (
    <section className={shellClassName}>
      <div className="celloWorkbenchToolbar">
        {fileName ? <strong className="celloWorkbenchFileName">{fileName}</strong> : null}
        <div className="celloWorkbenchTabs" role="tablist" aria-label="Workbook views">
          {availableViews.map((view) => (
            <button
              aria-controls={`${id}-panel-${view}`}
              aria-selected={selectedView === view}
              id={`${id}-tab-${view}`}
              key={view}
              onKeyDown={(event) => {
                handleTabKeyDown(event, view);
              }}
              onClick={() => {
                selectView(view);
              }}
              role="tab"
              tabIndex={selectedView === view ? 0 : -1}
              type="button"
            >
              <WorkbenchIcon name={view} />
              {labels?.[view] ?? defaultLabels[view]}
            </button>
          ))}
        </div>
      </div>
      <div aria-labelledby={`${id}-tab-${selectedView}`} className="celloWorkbenchPanel" id={`${id}-panel-${selectedView}`} role="tabpanel">
        {selectedView === "visual" ? (
          <CelloVisualEditor
            {...visualEditorProps}
            session={session}
            onRequestSourceView={requestSourceView}
            onCommandFailure={(failure) => {
              setActionMessage(failure.message);
              visualEditorProps?.onCommandFailure?.(failure);
            }}
          />
        ) : (
          <div className={`celloWorkbenchPanes ${selectedView === "split" ? "celloWorkbenchSplit" : ""}`}>
            {(selectedView === "source" || selectedView === "split") && (
              <div className="celloWorkbenchSourcePane" style={selectedView === "split" ? { flexBasis: `${editorBasis}%` } : undefined}>
                <SourcePane
                  session={session}
                  {...(sourceEditorProps ? { sourceProps: sourceEditorProps } : {})}
                  fileName={fileName}
                  copiedTarget={copiedTarget}
                  onCopy={(value, label) => void copyText(value, label)}
                  onDownload={downloadSource}
                  onFormat={(layout) => {
                    const result = session.format(layout);
                    setActionMessage(result.ok ? (layout === "pretty" ? "Source formatted." : "Source collapsed.") : `Format failed: ${result.message}`);
                  }}
                />
              </div>
            )}
            {selectedView === "split" && (
              <div
                className="celloWorkbenchDivider"
                role="separator"
                aria-label="Resize editor and preview panes"
                aria-orientation="vertical"
                aria-valuemin={splitPane.min}
                aria-valuemax={splitPane.max}
                aria-valuenow={Math.round(editorBasis)}
                tabIndex={0}
                onPointerDown={onDividerPointerDown}
                onPointerMove={onDividerPointerMove}
                onPointerUp={stopDrag}
                onPointerCancel={stopDrag}
                onKeyDown={onDividerKeyDown}
              />
            )}
            {(selectedView === "preview" || selectedView === "split") && (
              <div className="celloWorkbenchPreviewPane">
                <PreviewPane
                  session={session}
                  {...(htmlPreviewProps ? { previewProps: htmlPreviewProps } : {})}
                  copiedTarget={copiedTarget}
                  previewState={previewState}
                  onCopyPayload={(payload, label) => void copyPayload(payload, label)}
                  canDownload={canDownload}
                  onDownload={() => void downloadHtml()}
                  onPreviewStateChange={onPreviewStateChange}
                  setActionMessage={setActionMessage}
                />
              </div>
            )}
          </div>
        )}
      </div>
      <DiagnosticsBar
        actionMessage={actionMessage}
        diagnostics={diagnostics}
        hasErrors={diagnostics.some((diagnostic) => diagnostic.severity === "error")}
        issueCount={diagnostics.length}
      />
    </section>
  );
}

function normalizeViews(views: readonly CelloWorkbenchView[]): readonly [CelloWorkbenchView, ...CelloWorkbenchView[]] {
  const uniqueViews = [...new Set(views)];
  const firstView = uniqueViews[0];
  return firstView === undefined ? defaultViews : [firstView, ...uniqueViews.slice(1)];
}
