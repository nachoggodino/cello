import type { Diagnostic as CelloDiagnostic } from "../../../packages/core/src/runtime.js";
import type { ExtensionContext, TextDocument } from "vscode";
import * as vscode from "vscode";
import { createExternalSourceResolver } from "./externalSources.js";
import { getRustRuntime } from "./rustRuntime.js";

const diagnosticSource = "Cello";

export function registerDiagnostics(context: ExtensionContext): void {
  const collection = vscode.languages.createDiagnosticCollection("cello");

  const pending = new Map<TextDocument, NodeJS.Timeout>();
  const cancel = (document: TextDocument) => {
    clearTimeout(pending.get(document));
    pending.delete(document);
  };
  const refresh = (document: TextDocument) => {
    cancel(document);
    if (document.languageId === "cel") refreshDiagnostics(document, collection, pending);
  };
  for (const document of vscode.workspace.textDocuments) refresh(document);
  context.subscriptions.push(
    collection,
    new vscode.Disposable(() => {
      for (const document of pending.keys()) cancel(document);
    }),
    vscode.workspace.onDidOpenTextDocument(refresh),
    vscode.workspace.onDidChangeTextDocument((event) => {
      refresh(event.document);
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      cancel(document);
      collection.delete(document.uri);
    })
  );
}

function refreshDiagnostics(document: TextDocument, collection: vscode.DiagnosticCollection, pending: Map<TextDocument, NodeJS.Timeout>) {
  const validation = prepareValidation(document);
  const publish = (diagnostics: CelloDiagnostic[]) => {
    collection.set(
      document.uri,
      diagnostics.map((diagnostic) => toVsCodeDiagnostic(document, diagnostic))
    );
  };
  publish(validation.diagnostics);
  if (!validation.requiresEvaluation) return;
  // Keep syntax feedback immediate and coalesce evaluation while typing.
  const version = document.version;
  const timer = setTimeout(() => {
    void validation
      .finish()
      .then((result) => {
        if (pending.get(document) === timer && !document.isClosed && version === document.version) publish(result.diagnostics);
      })
      .catch((error: unknown) => {
        console.error("Cello formula evaluation failed", error);
      });
  }, 200);
  pending.set(document, timer);
}

function prepareValidation(document: TextDocument) {
  const text = document.getText();
  const runtime = getRustRuntime();
  let options;
  try {
    options = createExternalSourceResolver({
      documentUri: document.uri,
      workspaceFolders: vscode.workspace.workspaceFolders
    });
  } catch {
    /* An untitled document has no filesystem authority. */
  }
  return runtime.prepareValidation(text, options);
}

function toVsCodeDiagnostic(document: TextDocument, diagnostic: CelloDiagnostic): vscode.Diagnostic {
  const lineIndex = Math.min(Math.max((diagnostic.line ?? 1) - 1, 0), Math.max(document.lineCount - 1, 0));
  const line = document.lineAt(lineIndex);
  const start = new vscode.Position(lineIndex, 0);
  const end = line.text.length > 0 ? new vscode.Position(lineIndex, line.text.length) : start;
  const output = new vscode.Diagnostic(
    new vscode.Range(start, end),
    diagnostic.message,
    diagnostic.severity === "error" ? vscode.DiagnosticSeverity.Error : vscode.DiagnosticSeverity.Warning
  );
  output.source = diagnosticSource;
  output.code = diagnostic.code;
  return output;
}
