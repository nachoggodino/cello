import { workbookStem } from "../../core/src/shared/workbookFile.js";
import { useState } from "react";
import type { Diagnostic } from "../../core/src/shared/types.js";
import type { EditorSession } from "../../editor-core/src/session-model.js";
import { renderRetainedEditorHtml } from "../../editor-core/src/session-render.js";
import type { CelloPreviewState } from "./CelloHtmlPreview.js";

export type WorkbenchExport = (format: "cel" | "html", content: string, fileName: string) => void;

type DisplayDiagnostic = Pick<Diagnostic, "severity" | "sheet" | "line" | "message">;

export function downloadWorkbookFile(format: "cel" | "html", content: string, fileName: string): void {
  const blob = new Blob([content], { type: format === "cel" ? "text/plain;charset=utf-8" : "text/html" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 0);
}

export function useDownloadWorkbook(
  session: EditorSession,
  sourceRevision: number,
  previewState: CelloPreviewState,
  setActionMessage: (message: string) => void,
  fileName: string,
  exportFile: WorkbenchExport
) {
  const [downloading, setDownloading] = useState(false);
  const canDownload = !downloading && previewState.status === "ready" && previewState.revision === sourceRevision;
  const downloadHtml = async () => {
    if (!canDownload) return;
    const { source, revision } = session.getSnapshot();
    if (revision !== sourceRevision) return;
    setDownloading(true);
    try {
      const { strict, baseDir, readExternalSource } = session.getDocumentOptions();
      const options = {
        ...(strict === undefined ? {} : { strict }),
        ...(baseDir === undefined ? {} : { baseDir }),
        ...(readExternalSource === undefined ? {} : { readExternalSource })
      };
      const { html } = await renderRetainedEditorHtml(session, source, revision, options, true);
      if (!session.isCurrentRevision(revision)) return;
      exportFile("html", html, workbookStem(fileName) + ".html");
      setActionMessage("HTML export requested.");
    } catch {
      setActionMessage("Download failed: could not render the workbook.");
    } finally {
      setDownloading(false);
    }
  };
  return { canDownload, downloadHtml };
}

export function getWorkbenchDiagnostics(diagnostics: readonly DisplayDiagnostic[], previewState: CelloPreviewState): readonly DisplayDiagnostic[] {
  if (!previewState.error) {
    return [...diagnostics, ...(previewState.diagnostics ?? [])];
  }
  return [...diagnostics, { severity: "error", message: `Render failed: ${previewState.error}` }];
}
