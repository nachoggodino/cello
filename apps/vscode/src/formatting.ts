import * as vscode from "vscode";
import { getRustRuntime } from "./rustRuntime.js";

const CEL_SELECTOR: vscode.DocumentSelector = { language: "cel", scheme: "*" };

export function registerFormatting(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.languages.registerDocumentFormattingEditProvider(CEL_SELECTOR, {
      provideDocumentFormattingEdits(document) {
        return buildFormattingEdits(document);
      }
    }),
    vscode.commands.registerCommand("cello.formatDocument", async (uri?: vscode.Uri) => {
      await formatDocument(uri, "pretty");
    }),
    vscode.commands.registerCommand("cello.collapseDocument", async (uri?: vscode.Uri) => {
      await formatDocument(uri, "compact");
    })
  );
}

export function buildFormattingEdits(document: Pick<vscode.TextDocument, "getText" | "positionAt">, layout: "pretty" | "compact" = "pretty"): vscode.TextEdit[] {
  const source = document.getText();
  let formatted: string;
  try {
    formatted = getRustRuntime().formatSource(source, { layout });
  } catch {
    // Incomplete input cannot be safely formatted; keep the original text.
    return [];
  }
  if (formatted === source) {
    return [];
  }

  const fullRange = new vscode.Range(document.positionAt(0), document.positionAt(source.length));
  return [vscode.TextEdit.replace(fullRange, formatted)];
}

async function formatDocument(uri: vscode.Uri | undefined, layout: "pretty" | "compact"): Promise<void> {
  const document = await resolveFormatDocument(uri);
  if (!document || document.languageId !== "cel") {
    void vscode.window.showWarningMessage("Open a .cel or .cello file before formatting with Cello.");
    return;
  }

  const edits = buildFormattingEdits(document, layout);
  if (edits.length === 0) {
    return;
  }

  const workspaceEdit = new vscode.WorkspaceEdit();
  for (const edit of edits) {
    workspaceEdit.replace(document.uri, edit.range, edit.newText);
  }
  await vscode.workspace.applyEdit(workspaceEdit);
}

async function resolveFormatDocument(uri: vscode.Uri | undefined): Promise<vscode.TextDocument | undefined> {
  if (uri) {
    return vscode.workspace.openTextDocument(uri);
  }
  return vscode.window.activeTextEditor?.document;
}
