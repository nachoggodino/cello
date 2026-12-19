import { workbookExtension, workbookStem } from "../../../packages/core/src/shared/workbookFile.js";
import * as vscode from "vscode";
import { WorkbenchInputs } from "./workbenchInputs.js";
import { minimalTextEdit, normalizeSource, sameInputs } from "./workbenchProtocol.js";
import type { ClientMessage, ExternalInput, SnapshotMessage } from "./workbenchProtocol.js";

export class WorkbenchDocument {
  private queue = Promise.resolve();
  private applying = false;
  private disposed = false;
  private exporting = false;
  private readonly inputs = new WorkbenchInputs();
  private lastInputs: ExternalInput[] = [];
  private inputsVersion = 0;

  constructor(
    private readonly document: vscode.TextDocument,
    private readonly webview: Pick<vscode.Webview, "postMessage">
  ) {}

  dispose(): void {
    this.disposed = true;
  }

  changed(): void {
    if (!this.applying) this.publish();
  }

  receive(message: ClientMessage): void {
    if (this.disposed) return;
    if (message.type === "export") {
      void this.runExport(message);
      return;
    }
    this.queue = this.queue
      .then(async () => {
        if (!this.disposed) await this.handle(message);
      })
      .catch((error: unknown) => {
        if (!this.disposed) {
          void vscode.window.showErrorMessage(`Cello Workbench: ${error instanceof Error ? error.message : String(error)}`);
          this.publish(message.type === "edit" ? message.requestId : undefined, true);
        }
      });
  }

  private async handle(message: Exclude<ClientMessage, { type: "export" }>): Promise<void> {
    switch (message.type) {
      case "ready":
        this.publish();
        break;
      case "edit":
        await this.apply(message);
        break;
      case "save":
        await this.save(message.version);
        break;
    }
  }

  private async save(version: number): Promise<void> {
    if (this.document.version !== version) {
      this.publish();
      void vscode.window.showWarningMessage("Cello Workbench: The document changed before saving. Review it and save again.");
      return;
    }
    if (!(await this.document.save())) {
      void vscode.window.showErrorMessage("Cello Workbench: The document could not be saved.");
    }
  }

  private async runExport(message: Extract<ClientMessage, { type: "export" }>): Promise<void> {
    if (this.exporting) return;
    this.exporting = true;
    try {
      await this.exportFile(message.format, message.content);
    } catch (error) {
      if (!this.disposed) void vscode.window.showErrorMessage(`Cello Workbench export: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.exporting = false;
    }
  }

  private async apply(message: Extract<ClientMessage, { type: "edit" }>): Promise<void> {
    if (this.document.version !== message.version) {
      this.publish(message.requestId, true, message.inputsVersion);
      return;
    }
    const before = this.document.getText();
    const after = this.document.eol === vscode.EndOfLine.CRLF ? normalizeSource(message.source).replace(/\n/g, "\r\n") : normalizeSource(message.source);
    if (before === after) {
      this.publish(message.requestId, false, message.inputsVersion);
      return;
    }
    const edit = minimalTextEdit(before, after);
    const workspaceEdit = new vscode.WorkspaceEdit();
    workspaceEdit.replace(this.document.uri, new vscode.Range(this.document.positionAt(edit.start), this.document.positionAt(edit.end)), edit.text);
    this.applying = true;
    try {
      const applied = await vscode.workspace.applyEdit(workspaceEdit);
      this.publish(message.requestId, !applied || this.document.getText() !== after, message.inputsVersion);
    } finally {
      this.applying = false;
    }
  }

  private publish(requestId?: number, rejected = false, knownInputsVersion?: number): void {
    if (this.disposed) return;
    const source = normalizeSource(this.document.getText());
    const inputs = this.inputs.read(source, { documentUri: this.document.uri, workspaceFolders: vscode.workspace.workspaceFolders });
    if (!sameInputs(this.lastInputs, inputs)) {
      this.inputsVersion += 1;
      this.lastInputs = inputs;
    }
    const snapshot: SnapshotMessage = {
      type: "snapshot",
      source,
      version: this.document.version,
      fileName: this.document.fileName.split(/[\\/]/).pop() ?? "workbook.cel",
      inputsVersion: this.inputsVersion,
      ...(knownInputsVersion === this.inputsVersion ? {} : { inputs: this.lastInputs }),
      ...(requestId === undefined ? {} : { requestId }),
      ...(rejected ? { rejected } : {})
    };
    void this.webview.postMessage(snapshot);
  }

  private async exportFile(format: "cel" | "html", content: string): Promise<void> {
    const path = this.document.uri.path;
    const extension = workbookExtension(path) || ".cel";
    const suggested = this.document.uri.with({ path: workbookStem(path) + (format === "cel" ? "-copy" + extension : ".html") });
    const target = await vscode.window.showSaveDialog({
      defaultUri: suggested,
      filters: format === "cel" ? { "Cello source": [...new Set([extension.slice(1), "cel", "cello"])] } : { HTML: ["html"] }
    });
    if (!target || this.disposed) return;
    if (target.toString() === this.document.uri.toString()) {
      void vscode.window.showWarningMessage("Use Save to update the open document, or select a different export path.");
      return;
    }
    await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(content));
  }
}
