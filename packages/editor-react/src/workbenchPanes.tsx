import { workbookExtension } from "../../core/src/shared/workbookFile.js";
import type { Diagnostic } from "../../core/src/shared/types.js";
import type { EditorSession } from "../../editor-core/src/session-model.js";
import { CelloHtmlPreview } from "./CelloHtmlPreview.js";
import type { CelloHtmlPreviewProps, CelloPreviewState } from "./CelloHtmlPreview.js";
import { CelloSourceEditor } from "./CelloSourceEditor.js";
import type { CelloSourceEditorProps } from "./CelloSourceEditor.js";
import { useEditorSession } from "./useEditorSession.js";
import { ToolbarIcon } from "./workbenchToolbarIcons.js";
import { usePreviewFrame } from "./usePreviewFrame.js";
import type { VisualSelectionSummary } from "./types.js";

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
  const extension = workbookExtension(fileName) || ".cel";
  const sourceLabel = extension + " source";
  return (
    <section className="pane editorPane mobileVisible">
      <div className="paneHeader previewHeader">
        <div className="paneTitle">
          <strong>Source</strong>
        </div>
        <div className="paneActions editorActions">
          <button
            type="button"
            className="glassButton iconTextButton primaryAction"
            aria-label="Format"
            title="Format source"
            disabled={sourceProps?.readOnly}
            onClick={() => {
              onFormat("pretty");
            }}
          >
            <ToolbarIcon name="format" />
            <span>Format</span>
          </button>
          <button
            type="button"
            className="glassButton iconTextButton"
            aria-label="Collapse"
            title="Collapse source"
            disabled={sourceProps?.readOnly}
            onClick={() => {
              onFormat("compact");
            }}
          >
            <ToolbarIcon name="collapse" />
            <span>Collapse</span>
          </button>
          <CopyButton
            label={sourceLabel}
            copiedTarget={copiedTarget}
            onCopy={() => {
              onCopy(snapshot.source, sourceLabel);
            }}
          />
          <button
            type="button"
            className="glassButton iconButton exportAction"
            aria-label={`Download ${extension}`}
            title={`Download ${extension}`}
            onClick={() => {
              onDownload(snapshot.source, fileName);
            }}
          >
            <ToolbarIcon name="download" />
          </button>
        </div>
      </div>
      <CelloSourceEditor {...sourceProps} className={["playgroundSourceEditor", sourceProps?.className].filter(Boolean).join(" ")} session={session} showToolbar={false} />
    </section>
  );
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
  issueCount,
  selection
}: {
  actionMessage: string;
  diagnostics: readonly DisplayDiagnostic[];
  hasErrors: boolean;
  issueCount: number;
  selection?: VisualSelectionSummary | undefined;
}) {
  return (
    <footer className={`diagnostics ${hasErrors ? "hasErrors" : issueCount > 0 ? "hasWarnings" : ""}`}>
      <div className="diagnosticSummary">
        {selection && selection.cells > 1 && <SelectionCount selection={selection} />}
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

function SelectionCount({ selection }: { selection: VisualSelectionSummary }) {
  const { cells, rows, columns } = selection;
  return (
    <span className="celloSelectionCount" aria-label="Selection summary" aria-live="polite">
      {cells} cells{rows > 1 ? ` · ${rows} rows` : ""}
      {columns > 1 ? ` · ${columns} columns` : ""}
    </span>
  );
}

function formatDiagnostic(diagnostic: DisplayDiagnostic): string {
  const location = [diagnostic.sheet, diagnostic.line ? `line ${diagnostic.line}` : ""].filter(Boolean).join(", ");
  return `${diagnostic.severity.toUpperCase()}${location ? ` (${location})` : ""}: ${diagnostic.message}`;
}
