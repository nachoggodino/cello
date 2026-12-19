import { useCallback, useId, useState } from "react";
import type { KeyboardEvent } from "react";
import type { EditorSession } from "../../editor-core/src/session-model.js";
import { useClipboardStatus } from "./useClipboardStatus.js";
import { useEditorSession } from "./useEditorSession.js";
import { DiagnosticsBar, PreviewPane, SourcePane } from "./workbenchPanes.js";
import { downloadWorkbookFile, getWorkbenchDiagnostics, useDownloadWorkbook } from "./workbenchActions.js";
import type { WorkbenchExport } from "./workbenchActions.js";
import type { CelloHtmlPreviewProps, CelloPreviewState } from "./CelloHtmlPreview.js";
import type { CelloSourceEditorProps } from "./CelloSourceEditor.js";
import { CelloVisualEditor } from "./CelloVisualEditor.js";
import type { SessionCelloVisualEditorProps, VisualSelectionSummary } from "./types.js";
import { WorkbenchIcon } from "./workbenchIcons.js";
import { useResizableSplit } from "./useResizableSplit.js";

export type CelloWorkbenchView = "source" | "split" | "preview" | "visual";

export interface CelloWorkbenchProps {
  session: EditorSession;
  activeView?: CelloWorkbenchView;
  defaultActiveView?: CelloWorkbenchView;
  views?: readonly CelloWorkbenchView[];
  labels?: Partial<Record<CelloWorkbenchView, string>>;
  className?: string;
  fileName?: string;
  showFileName?: boolean;
  sourceEditorProps?: Omit<CelloSourceEditorProps, "session">;
  visualEditorProps?: Omit<SessionCelloVisualEditorProps, "session">;
  htmlPreviewProps?: Omit<CelloHtmlPreviewProps, "session">;
  onActiveViewChange?: (view: CelloWorkbenchView) => void;
  onExport?: WorkbenchExport;
}

const defaultViews: readonly [CelloWorkbenchView, ...CelloWorkbenchView[]] = ["source", "split", "preview", "visual"];
const defaultLabels: Record<CelloWorkbenchView, string> = {
  source: "Source",
  split: "Source + Preview",
  visual: "Visual editor",
  preview: "Preview"
};

/** Shared shell for all four session-backed views. */
export function CelloWorkbench(props: CelloWorkbenchProps) {
  const id = useId();
  const fileName = props.fileName ?? "workbook.cel";
  const { views, selectedView, selectView } = useWorkbenchView(props);
  const actions = useWorkbenchActions(props, fileName);
  const [selection, setSelection] = useState<VisualSelectionSummary>();
  const hostSelectionChange = props.visualEditorProps?.onSelectionChange;
  const onSelectionChange = useCallback(
    (summary: VisualSelectionSummary) => {
      setSelection(summary);
      hostSelectionChange?.(summary);
    },
    [hostSelectionChange]
  );
  return (
    <section className={["celloWorkbench", props.className].filter(Boolean).join(" ")}>
      <WorkbenchTabs
        id={id}
        fileName={props.showFileName === false ? "" : fileName}
        views={views}
        selectedView={selectedView}
        labels={props.labels ?? defaultLabels}
        selectView={selectView}
      />
      <div aria-labelledby={`${id}-tab-${selectedView}`} className="celloWorkbenchPanel" id={`${id}-panel-${selectedView}`} role="tabpanel">
        <WorkbenchContent props={props} view={selectedView} fileName={fileName} actions={actions} selectView={selectView} onSelectionChange={onSelectionChange} />
      </div>
      <DiagnosticsBar
        actionMessage={actions.actionMessage}
        diagnostics={actions.diagnostics}
        hasErrors={actions.diagnostics.some((diagnostic) => diagnostic.severity === "error")}
        issueCount={actions.diagnostics.length}
        selection={selectedView === "visual" ? selection : undefined}
      />
    </section>
  );
}

function useWorkbenchView({ activeView, defaultActiveView = "source", views = defaultViews, onActiveViewChange }: CelloWorkbenchProps) {
  const availableViews = normalizeViews(views);
  const [internalView, setInternalView] = useState(defaultActiveView);
  const requested = activeView ?? internalView;
  const selectedView = availableViews.includes(requested) ? requested : availableViews[0];
  const selectView = (view: CelloWorkbenchView) => {
    if (activeView === undefined) setInternalView(view);
    onActiveViewChange?.(view);
  };
  return { views: availableViews, selectedView, selectView };
}

function WorkbenchTabs({
  id,
  fileName,
  views,
  selectedView,
  labels,
  selectView
}: {
  id: string;
  fileName: string;
  views: readonly [CelloWorkbenchView, ...CelloWorkbenchView[]];
  selectedView: CelloWorkbenchView;
  labels: Partial<Record<CelloWorkbenchView, string>>;
  selectView: (view: CelloWorkbenchView) => void;
}) {
  const handleKey = (event: KeyboardEvent<HTMLButtonElement>, view: CelloWorkbenchView) => {
    const offset = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!offset) return;
    event.preventDefault();
    const next = views[(views.indexOf(view) + offset + views.length) % views.length] ?? views[0];
    selectView(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  };
  return (
    <div className={`celloWorkbenchToolbar${fileName ? "" : " centered"}`}>
      {fileName && <strong className="celloWorkbenchFileName">{fileName}</strong>}
      <div className="celloWorkbenchTabs" role="tablist" aria-label="Workbook views">
        {views.map((view) => (
          <button
            aria-controls={`${id}-panel-${view}`}
            aria-selected={selectedView === view}
            aria-label={labels[view] ?? defaultLabels[view]}
            title={labels[view] ?? defaultLabels[view]}
            id={`${id}-tab-${view}`}
            key={view}
            onKeyDown={(event) => {
              handleKey(event, view);
            }}
            onClick={() => {
              selectView(view);
            }}
            role="tab"
            tabIndex={selectedView === view ? 0 : -1}
            type="button"
          >
            <WorkbenchIcon name={view} />
            <span>{labels[view] ?? defaultLabels[view]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function useWorkbenchActions({ session, htmlPreviewProps, onExport = downloadWorkbookFile }: CelloWorkbenchProps, fileName: string) {
  const snapshot = useEditorSession(session);
  const [previewState, setPreviewState] = useState<CelloPreviewState>({ revision: -1, html: "", status: "idle" });
  const clipboard = useClipboardStatus();
  const { canDownload, downloadHtml } = useDownloadWorkbook(session, snapshot.revision, previewState, clipboard.setActionMessage, fileName, onExport);
  const hostCallback = htmlPreviewProps?.onStateChange;
  const onPreviewStateChange = useCallback(
    (state: CelloPreviewState) => {
      setPreviewState(state);
      hostCallback?.(state);
    },
    [hostCallback]
  );
  const diagnostics = previewState.revision === snapshot.revision ? getWorkbenchDiagnostics(snapshot.document.diagnostics, previewState) : snapshot.document.diagnostics;
  return { ...clipboard, previewState, canDownload, downloadHtml, onPreviewStateChange, diagnostics, onExport };
}

type WorkbenchActions = ReturnType<typeof useWorkbenchActions>;

function WorkbenchContent({
  props,
  view,
  fileName,
  actions,
  selectView,
  onSelectionChange
}: {
  props: CelloWorkbenchProps;
  view: CelloWorkbenchView;
  fileName: string;
  actions: WorkbenchActions;
  selectView: (view: CelloWorkbenchView) => void;
  onSelectionChange: (summary: VisualSelectionSummary) => void;
}) {
  const split = useResizableSplit();
  if (view === "visual") {
    return (
      <CelloVisualEditor
        {...props.visualEditorProps}
        session={props.session}
        onSelectionChange={onSelectionChange}
        onRequestSourceView={() => {
          selectView("source");
          props.visualEditorProps?.onRequestSourceView?.();
        }}
        onCommandFailure={(failure) => {
          actions.setActionMessage(failure.message);
          props.visualEditorProps?.onCommandFailure?.(failure);
        }}
      />
    );
  }
  return <WorkbenchPanes props={props} view={view} fileName={fileName} actions={actions} split={split} />;
}

function WorkbenchPanes({
  props,
  view,
  fileName,
  actions,
  split
}: {
  props: CelloWorkbenchProps;
  view: Exclude<CelloWorkbenchView, "visual">;
  fileName: string;
  actions: WorkbenchActions;
  split: ReturnType<typeof useResizableSplit>;
}) {
  const { session, sourceEditorProps, htmlPreviewProps } = props;
  const divided = view === "split";
  return (
    <div className={`celloWorkbenchPanes ${divided ? "celloWorkbenchSplit" : ""}`}>
      {(view === "source" || divided) && (
        <div className="celloWorkbenchSourcePane" style={divided ? { flexBasis: `${split.editorBasis}%` } : undefined}>
          <SourcePane
            session={session}
            {...(sourceEditorProps ? { sourceProps: sourceEditorProps } : {})}
            fileName={fileName}
            copiedTarget={actions.copiedTarget}
            onCopy={(value, label) => void actions.copyText(value, label)}
            onDownload={(source, name) => {
              actions.onExport("cel", source, name);
            }}
            onFormat={(layout) => {
              const result = session.format(layout);
              actions.setActionMessage(result.ok ? (layout === "pretty" ? "Source formatted." : "Source collapsed.") : `Format failed: ${result.message}`);
            }}
          />
        </div>
      )}
      {divided && <WorkbenchDivider split={split} />}
      {(view === "preview" || divided) && (
        <div className="celloWorkbenchPreviewPane">
          <PreviewPane
            session={session}
            {...(htmlPreviewProps ? { previewProps: htmlPreviewProps } : {})}
            copiedTarget={actions.copiedTarget}
            previewState={actions.previewState}
            onCopyPayload={(payload, label) => void actions.copyPayload(payload, label)}
            canDownload={actions.canDownload}
            onDownload={() => void actions.downloadHtml()}
            onPreviewStateChange={actions.onPreviewStateChange}
            setActionMessage={actions.setActionMessage}
          />
        </div>
      )}
    </div>
  );
}

function WorkbenchDivider({ split }: { split: ReturnType<typeof useResizableSplit> }) {
  return (
    <div
      className="celloWorkbenchDivider"
      role="separator"
      aria-label="Resize editor and preview panes"
      aria-orientation="vertical"
      aria-valuemin={split.splitPane.min}
      aria-valuemax={split.splitPane.max}
      aria-valuenow={Math.round(split.editorBasis)}
      tabIndex={0}
      onPointerDown={split.onDividerPointerDown}
      onPointerMove={split.onDividerPointerMove}
      onPointerUp={split.stopDrag}
      onPointerCancel={split.stopDrag}
      onKeyDown={split.onDividerKeyDown}
    />
  );
}

function normalizeViews(views: readonly CelloWorkbenchView[]): readonly [CelloWorkbenchView, ...CelloWorkbenchView[]] {
  const uniqueViews = [...new Set(views)];
  const firstView = uniqueViews[0];
  return firstView === undefined ? defaultViews : [firstView, ...uniqueViews.slice(1)];
}
