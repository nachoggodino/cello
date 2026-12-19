import { workbookExtension } from "../../../packages/core/src/shared/workbookFile.js";
import * as vscode from "vscode";
import { WorkbenchDocument } from "./workbenchDocument.js";
import { parseClientMessage } from "./workbenchProtocol.js";

const viewType = "cello.workbench";

export function registerWorkbench(context: vscode.ExtensionContext): void {
  const provider = new WorkbenchProvider(context.extensionUri);
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(viewType, provider, { supportsMultipleEditorsPerDocument: false, webviewOptions: { retainContextWhenHidden: true } }),
    vscode.commands.registerCommand("cello.openWorkbench", async (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (!target || !workbookExtension(target.path)) {
        void vscode.window.showWarningMessage("Open a .cel or .cello file before starting the Cello Workbench.");
        return;
      }
      await vscode.commands.executeCommand("vscode.openWith", target, viewType);
    })
  );
}

class WorkbenchProvider implements vscode.CustomTextEditorProvider {
  constructor(private readonly extensionUri: vscode.Uri) {}

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const dist = vscode.Uri.joinPath(this.extensionUri, "dist");
    panel.webview.options = { enableScripts: true, localResourceRoots: [dist] };
    const bridge = new WorkbenchDocument(document, panel.webview);
    const change = vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document === document && event.contentChanges.length) bridge.changed();
    });
    const receiver = panel.webview.onDidReceiveMessage((value: unknown) => {
      const message = parseClientMessage(value);
      if (message) bridge.receive(message);
    });
    panel.onDidDispose(() => {
      bridge.dispose();
      change.dispose();
      receiver.dispose();
    });
    panel.webview.html = workbenchHtml(panel.webview, dist);
  }
}

function workbenchHtml(webview: vscode.Webview, dist: vscode.Uri): string {
  const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, "workbench", "workbench.js"));
  const css = webview.asWebviewUri(vscode.Uri.joinPath(dist, "workbench", "workbench.css"));
  const wasm = webview.asWebviewUri(vscode.Uri.joinPath(dist, "cello-core.wasm"));
  return `<!doctype html>
<html lang="en" class="celloHostTheme">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${webview.cspSource} 'wasm-unsafe-eval'; style-src ${webview.cspSource} 'unsafe-inline'; connect-src ${webview.cspSource}; img-src ${webview.cspSource} data:; font-src ${webview.cspSource}; frame-src 'self' about:;">
  <link rel="stylesheet" href="${css.toString()}">
  <title>Cello Workbench</title>
</head>
<body>
  <div id="root" data-wasm="${wasm.toString()}"></div>
  <script type="module" src="${script.toString()}"></script>
</body>
</html>`;
}
