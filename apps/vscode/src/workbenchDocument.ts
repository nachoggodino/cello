import * as vscode from "vscode";
import { readWorkbenchInputs } from "./workbenchInputs.js";
import { minimalTextEdit, normalizeSource } from "./workbenchProtocol.js";
import type { ClientMessage, DocumentSnapshot } from "./workbenchProtocol.js";

export class WorkbenchDocument {
  private queue = Promise.resolve();
  private applying = false;
  private disposed = false;

  constructor(
    private readonly document: vscode.TextDocument,
    private readonly webview: vscode.Webview
  ) {}

  dispose(): void {
    this.disposed = true;
  }

  changed(): void {
    if (!this.applying) this.publish();
  }

  receive(message: ClientMessage): void {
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

  private async handle(message: ClientMessage): Promise<void> {
    switch (message.type) {
      case "ready":
        this.publish();
        break;
      case "edit":
        await this.apply(message);
        break;
      case "save":
        if (this.document.version === message.version) await this.document.save();
        else this.publish();
        break;
      case "export":
        await this.exportFile(message.format, message.content);
        break;
    }
  }

  private async apply(message: Extract<ClientMessage, { type: "edit" }>): Promise<void> {
    if (this.document.version !== message.version) {
      this.publish(message.requestId, true);
      return;
    }
    const before = this.document.getText();
    const after = this.document.eol === vscode.EndOfLine.CRLF ? normalizeSource(message.source).replace(/\n/g, "\r\n") : normalizeSource(message.source);
    if (before === after) {
      this.publish(message.requestId);
      return;
    }
    const edit = minimalTextEdit(before, after);
    const workspaceEdit = new vscode.WorkspaceEdit();
    workspaceEdit.replace(this.document.uri, new vscode.Range(this.document.positionAt(edit.start), this.document.positionAt(edit.end)), edit.text);
    this.applying = true;
    try {
      const applied = await vscode.workspace.applyEdit(workspaceEdit);
      this.publish(message.requestId, !applied || this.document.getText() !== after);
    } finally {
      this.applying = false;
    }
  }

  private publish(requestId?: number, rejected = false): void {
    if (this.disposed) return;
    const source = normalizeSource(this.document.getText());
    const snapshot: DocumentSnapshot = {
      type: "snapshot",
      source,
      version: this.document.version,
      fileName: this.document.fileName.split(/[\\/]/).pop() ?? "workbook.cel",
      inputs: readWorkbenchInputs(source, { documentUri: this.document.uri, workspaceFolders: vscode.workspace.workspaceFolders }),
      ...(requestId === undefined ? {} : { requestId }),
      ...(rejected ? { rejected } : {})
    };
    void this.webview.postMessage(snapshot);
  }

  private async exportFile(format: "cel" | "html", content: string): Promise<void> {
    const suggested = this.document.uri.with({ path: this.document.uri.path.replace(/\.cel$/i, "") + (format === "cel" ? "-copy.cel" : ".html") });
    const target = await vscode.window.showSaveDialog({ defaultUri: suggested, filters: format === "cel" ? { "Cello source": ["cel"] } : { HTML: ["html"] } });
    if (!target) return;
    if (target.toString() === this.document.uri.toString()) {
      void vscode.window.showWarningMessage("Use Save to update the open document, or select a different export path.");
      return;
    }
    await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(content));
  }
}
