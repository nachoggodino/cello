import type { Diagnostic as CelloDiagnostic } from "@nachoggodino/cello";
import { evaluate, parse } from "@nachoggodino/cello";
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
  const workbook = parseDocument(document);
  const publish = (diagnostics: CelloDiagnostic[]) => {
    collection.set(
      document.uri,
      diagnostics.map((diagnostic) => toVsCodeDiagnostic(document, diagnostic))
    );
  };
  publish(workbook.diagnostics);
  if (!workbook.sheets.some((sheet) => sheet.rows.some((row) => row.cells.some((cell) => cell.kind === "formula")))) return;
  // Keep syntax feedback immediate and coalesce evaluation while typing.
  const version = document.version;
  const timer = setTimeout(() => {
    void evaluate(workbook)
      .then((result) => {
        if (pending.get(document) === timer && !document.isClosed && version === document.version) publish(result.diagnostics);
      })
      .catch((error: unknown) => {
        console.error("Cello formula evaluation failed", error);
      });
  }, 200);
  pending.set(document, timer);
}

function parseDocument(document: TextDocument) {
  const text = document.getText();
  const parseSource = getRustRuntime()?.parse ?? parse;
  try {
    const externalSources = createExternalSourceResolver({
      documentUri: document.uri,
      workspaceFolders: vscode.workspace.workspaceFolders
    });
    return parseSource(text, externalSources);
  } catch {
    return parseSource(text);
  }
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
