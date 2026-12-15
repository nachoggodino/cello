import { useState } from "react";
import type { Diagnostic } from "../../core/src/shared/types.js";
import type { EditorSession } from "../../editor-core/src/session-model.js";
import { renderRetainedEditorHtml } from "../../editor-core/src/session-render.js";
import { CelloHtmlPreview } from "./CelloHtmlPreview.js";
import type { CelloHtmlPreviewProps, CelloPreviewState } from "./CelloHtmlPreview.js";
import { CelloSourceEditor } from "./CelloSourceEditor.js";
import type { CelloSourceEditorProps } from "./CelloSourceEditor.js";
import { useEditorSession } from "./useEditorSession.js";
import { ToolbarIcon } from "./workbenchToolbarIcons.js";
import { usePreviewFrame } from "./usePreviewFrame.js";

export function SourcePane({
  session,
  sourceProps,
  fileName,
  copiedTarget,
  onCopy,
  onFormat,
  onDownload
}: {
  session: EditorSession;
  sourceProps?: Omit<CelloSourceEditorProps, "session">;
  fileName: string;
  copiedTarget: string;
  onCopy: (value: string, label: string) => void;
  onFormat: (layout: "pretty" | "compact") => void;
  onDownload: (source: string, fileName: string) => void;
}) {
  const snapshot = useEditorSession(session);
  return (
    <section className="pane editorPane mobileVisible">
      <div className="paneHeader previewHeader">
        <div className="paneTitle">
          <strong>Source</strong>
        </div>
        <div className="paneActions editorActions">
          <button type="button" className="glassButton iconTextButton primaryAction" disabled={sourceProps?.readOnly} onClick={() => onFormat("pretty")}>
            <ToolbarIcon name="format" />
            <span>Format</span>
          </button>
          <button type="button" className="glassButton iconTextButton" disabled={sourceProps?.readOnly} onClick={() => onFormat("compact")}>
            <ToolbarIcon name="collapse" />
            <span>Collapse</span>
          </button>
          <CopyButton label=".cel source" copiedTarget={copiedTarget} onCopy={() => onCopy(snapshot.source, ".cel source")} />
          <button
            type="button"
            className="glassButton iconButton exportAction"
            aria-label="Download .cel"
            title="Download .cel"
            onClick={() => onDownload(snapshot.source, fileName)}
          >
            <ToolbarIcon name="download" />
          </button>
        </div>
      </div>
      <CelloSourceEditor {...sourceProps} className={["playgroundSourceEditor", sourceProps?.className].filter(Boolean).join(" ")} session={session} showToolbar={false} />
    </section>
  );
}

export function downloadSource(source: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([source], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function useDownloadWorkbook(
  session: EditorSession,
  sourceRevision: number,
  previewState: CelloPreviewState,
  setActionMessage: (message: string) => void,
  fileName: string
) {
  const [downloading, setDownloading] = useState(false);
  const canDownload = !downloading && previewState.status === "ready" && previewState.revision === sourceRevision;
  const downloadHtml = async () => {
    if (!canDownload) {
      return;
    }
    const { source, revision } = session.getSnapshot();
    if (revision !== sourceRevision) return;
    setDownloading(true);
    try {
      // The script-free iframe is hosted by React; a downloaded workbook needs its own controls.
      const { strict, baseDir, readExternalSource } = session.getDocumentOptions();
      const options = {
        ...(strict === undefined ? {} : { strict }),
        ...(baseDir === undefined ? {} : { baseDir }),
        ...(readExternalSource === undefined ? {} : { readExternalSource })
      };
      const retained = await renderRetainedEditorHtml(session, source, revision, options, true);
      const { html } = retained;
      if (!session.isCurrentRevision(revision)) {
        return;
      }
      const blob = new Blob([html], { type: "text/html" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName.replace(/\.cel$/i, "") + ".html";
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => {
        URL.revokeObjectURL(url);
      }, 0);
      setActionMessage("HTML download started.");
    } catch {
      setActionMessage("Download failed: could not render the workbook.");
    } finally {
      setDownloading(false);
    }
  };
  return { canDownload, downloadHtml };
}

export function PreviewPane({
  copiedTarget,
  previewProps,
  previewState,
  session,
  onCopyPayload,
  canDownload,
  onDownload,
  onPreviewStateChange,
  setActionMessage
}: {
  copiedTarget: string;
  previewProps?: Omit<CelloHtmlPreviewProps, "session">;
  previewState: CelloPreviewState;
  session: EditorSession;
  onCopyPayload: (payload: { html: string; plainText: string }, label: string) => void;
  canDownload: boolean;
  onDownload: () => void;
  onPreviewStateChange: (state: CelloPreviewState) => void;
  setActionMessage: (message: string) => void;
}) {
  const previewTitle = previewState.status === "rendering" ? "Rendering" : previewState.status === "error" ? "Last good render" : "Live render";
  const { copyVisibleTable, onFrameLoad } = usePreviewFrame({
    html: previewState.html,
    mobileVisible: true,
    onCopyPayload,
    setActionMessage
  });

  return (
    <div className="previewRegion">
      <section className="pane previewPane mobileVisible">
        <div className="paneHeader previewHeader">
          <div className="paneTitle">
            <span>{previewTitle}</span>
            <strong>Preview</strong>
          </div>
          <div className="paneActions">
            <CopyButton label="Table" copiedTarget={copiedTarget} disabled={!previewState.html} onCopy={copyVisibleTable} />
            <button type="button" className="glassButton iconButton exportAction" aria-label="Download HTML" title="Download HTML" onClick={onDownload} disabled={!canDownload}>
              <ToolbarIcon name="download" />
            </button>
          </div>
        </div>
        <div className="previewFrameWrap">
          {previewState.status === "rendering" && <div className="previewOverlay">Rendering...</div>}
          <CelloHtmlPreview
            {...previewProps}
            className={["playgroundHtmlPreview", previewProps?.className].filter(Boolean).join(" ")}
            debounceMs={previewProps?.debounceMs ?? 0}
            iframeTitle={previewProps?.iframeTitle ?? "Rendered Cello workbook"}
            onFrameLoad={(frame) => {
              onFrameLoad(frame);
              previewProps?.onFrameLoad?.(frame);
            }}
            onStateChange={onPreviewStateChange}
            session={session}
          />
        </div>
      </section>
    </div>
  );
}

export function CopyButton({ copiedTarget, disabled = false, label, onCopy }: { copiedTarget: string; disabled?: boolean; label: string; onCopy: () => void }) {
  const copied = copiedTarget === label;

  return (
    <button type="button" className={`glassButton iconButton ${copied ? "success" : ""}`} aria-label={`Copy ${label}`} title={`Copy ${label}`} onClick={onCopy} disabled={disabled}>
      <ToolbarIcon name={copied ? "check" : "copy"} />
    </button>
  );
}

type DisplayDiagnostic = Pick<Diagnostic, "severity" | "sheet" | "line" | "message">;

export function DiagnosticsBar({
  actionMessage,
  diagnostics,
  hasErrors,
  issueCount
}: {
  actionMessage: string;
  diagnostics: readonly DisplayDiagnostic[];
  hasErrors: boolean;
  issueCount: number;
}) {
  return (
    <footer className={`diagnostics ${hasErrors ? "hasErrors" : issueCount > 0 ? "hasWarnings" : ""}`}>
      <div className="diagnosticSummary">
        <strong>{issueCount === 0 ? "No issues" : `${issueCount} ${issueCount === 1 ? "issue" : "issues"}`}</strong>
        <span>{issueCount === 0 ? actionMessage || "The workbook parsed and rendered cleanly." : "Review diagnostics below."}</span>
      </div>
      {issueCount > 0 && (
        <ol className="diagnosticList" aria-label="Diagnostics">
          {diagnostics.map((diagnostic, index) => (
            <li key={`${diagnostic.severity}-${diagnostic.sheet ?? ""}-${diagnostic.line ?? ""}-${index}`}>{formatDiagnostic(diagnostic)}</li>
          ))}
        </ol>
      )}
    </footer>
  );
}

export function getWorkbenchDiagnostics(diagnostics: readonly DisplayDiagnostic[], previewState: CelloPreviewState): readonly DisplayDiagnostic[] {
  if (!previewState.error) {
    return [...diagnostics, ...(previewState.diagnostics ?? [])];
  }
  return [...diagnostics, { severity: "error", message: `Render failed: ${previewState.error}` }];
}

function formatDiagnostic(diagnostic: DisplayDiagnostic): string {
  const location = [diagnostic.sheet, diagnostic.line ? `line ${diagnostic.line}` : ""].filter(Boolean).join(", ");
  return `${diagnostic.severity.toUpperCase()}${location ? ` (${location})` : ""}: ${diagnostic.message}`;
}
