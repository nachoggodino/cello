import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import * as vscode from "vscode";
import { WorkbenchDocument } from "../../src/workbenchDocument.js";
import { hydrateSnapshot } from "../../src/workbenchProtocol.js";
import type { DocumentSnapshot } from "../../src/workbenchProtocol.js";
import { DocumentSync } from "../../webview/documentSync.js";

const extensionId = "nachoggodino.cello-vscode";

export async function run(): Promise<void> {
  const workspace = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspace, "The controlled extension-host workspace must be open.");

  const reportUri = vscode.Uri.joinPath(workspace.uri, "report.cel");
  const report = await vscode.workspace.openTextDocument(reportUri);
  const editor = await vscode.window.showTextDocument(report);
  const extension = vscode.extensions.getExtension(extensionId);
  assert.ok(extension, `Expected extension ${extensionId} to be installed.`);
  await extension.activate();

  await runActivationCase(extension, report);
  await runDiagnosticsCase(editor, report);
  await runFormattingCase(editor, report);
  await runPreviewCase(report, reportUri);
  await runWorkbenchCase(report);
  await runWorkbenchAliasCase();
  await runWorkbenchBridgeCase();
  await runExternalSourceCase(workspace);
  await runSymlinkDenialCase(workspace);
}

async function runActivationCase(extension: vscode.Extension<unknown>, report: vscode.TextDocument): Promise<void> {
  await runCase("activates and registers the Cello language", async () => {
    assert.equal(extension.isActive, true);
    assert.equal(report.languageId, "cel");
    assert.ok((await vscode.languages.getLanguages()).includes("cel"));
  });
}

async function runDiagnosticsCase(editor: vscode.TextEditor, report: vscode.TextDocument): Promise<void> {
  await runCase("publishes and clears live parser and formula diagnostics", async () => {
    const original = report.getText();
    const applied = await editor.edit((builder) => {
      builder.replace(fullDocumentRange(report), "@sheet Report\nthis is not a row\n| Valid |");
    });
    assert.equal(applied, true);

    await waitFor(() => vscode.languages.getDiagnostics(report.uri).length === 1);
    const [diagnostic] = vscode.languages.getDiagnostics(report.uri);
    assert.ok(diagnostic);
    assert.equal(diagnostic.severity, vscode.DiagnosticSeverity.Warning);
    assert.equal(diagnostic.range.start.line, 1);
    assert.equal(diagnostic.source, "Cello");
    assert.match(diagnostic.message, /Skipped non-row line/);

    await editor.edit((builder) => {
      builder.replace(fullDocumentRange(report), "@sheet Report\n| =1/0 |");
    });
    await waitFor(() => vscode.languages.getDiagnostics(report.uri).some((item) => item.code === "formula-runtime-error" && item.range.start.line === 1));

    await editor.edit((builder) => {
      builder.replace(fullDocumentRange(report), original);
    });
    await waitFor(() => vscode.languages.getDiagnostics(report.uri).length === 0);
  });
}

async function runFormattingCase(editor: vscode.TextEditor, report: vscode.TextDocument): Promise<void> {
  await runCase("formats a live Cello document through the registered provider", async () => {
    const original = report.getText();
    const applied = await editor.edit((builder) => {
      builder.replace(fullDocumentRange(report), "@sheet Report\n| A | Longer |\n| 1 | 2 |");
    });
    assert.equal(applied, true);

    const edits = await vscode.commands.executeCommand<vscode.TextEdit[]>("vscode.executeFormatDocumentProvider", report.uri);
    assert.ok(edits.length > 0, "The registered formatter must return edits for an unformatted document.");
    assert.equal(
      await editor.edit((builder) => {
        for (const edit of edits) {
          builder.replace(edit.range, edit.newText);
        }
      }),
      true
    );
    assert.equal(report.getText(), "@sheet Report\n| A | Longer |\n| 1 | 2      |");

    await editor.edit((builder) => {
      builder.replace(fullDocumentRange(report), "@sheet Report\n| A | Longer |\n| 1 | 2 |");
    });
    await vscode.commands.executeCommand("cello.formatDocument", report.uri);
    assert.equal(report.getText(), "@sheet Report\n| A | Longer |\n| 1 | 2      |");

    await editor.edit((builder) => {
      builder.replace(fullDocumentRange(report), original);
    });
  });
}

async function runPreviewCase(report: vscode.TextDocument, reportUri: vscode.Uri): Promise<void> {
  const previewTitle = "Preview " + basename(reportUri.fsPath);
  await runCase("opens, refreshes, reveals, and closes a preview panel", async () => {
    await vscode.commands.executeCommand("cello.openPreview");
    await waitFor(() => findPreviewTab(previewTitle) !== undefined);
    await vscode.commands.executeCommand("cello.openPreviewToSide", reportUri);
    assert.ok(findPreviewTab(previewTitle));

    const workspaceEdit = new vscode.WorkspaceEdit();
    workspaceEdit.insert(report.uri, report.positionAt(report.getText().length), "\n| Refreshed | 9 |");
    assert.equal(await vscode.workspace.applyEdit(workspaceEdit), true);

    await delay(400);
    assert.ok(findPreviewTab(previewTitle));
    await closeTab(findPreviewTab(previewTitle));
  });
}

async function runWorkbenchCase(report: vscode.TextDocument): Promise<void> {
  await runCase("opens the optional custom editor without replacing the native text editor", async () => {
    await vscode.window.showTextDocument(report);
    await vscode.commands.executeCommand("cello.openWorkbench", report.uri);
    const findWorkbench = () =>
      vscode.window.tabGroups.all.flatMap((group) => group.tabs).find((tab) => tab.input instanceof vscode.TabInputCustom && tab.input.viewType === "cello.workbench");
    await waitFor(() => findWorkbench() !== undefined);
    await closeTab(findWorkbench());
    await vscode.window.showTextDocument(report);
    assert.equal(vscode.window.activeTextEditor?.document.uri.toString(), report.uri.toString());
  });
}

async function runWorkbenchAliasCase(): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), "cello-alias-host-"));
  try {
    for (const filename of ["alias.cello", "alias.CeLLo"]) {
      const path = join(directory, filename);
      writeFileSync(path, "@sheet Report\n| A | 1 |");
      const uri = vscode.Uri.file(path);
      const document = await vscode.workspace.openTextDocument(uri);
      assert.equal(document.languageId, "cel");
      const editor = await vscode.window.showTextDocument(document);
      await runDiagnosticsCase(editor, document);
      await runFormattingCase(editor, document);
      await runPreviewCase(document, uri);
      await runWorkbenchCase(document);
      await exerciseWorkbenchBridge(document);
      assert.equal(document.uri.fsPath, path);
      await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function runWorkbenchBridgeCase(): Promise<void> {
  await runCase("synchronizes Workbench edits with a real VS Code document and saves them", async () => {
    const directory = mkdtempSync(join(tmpdir(), "cello-workbench-host-"));
    const path = join(directory, "bridge.cel");
    writeFileSync(path, "@sheet Report\n| Original |");
    try {
      const report = await vscode.workspace.openTextDocument(vscode.Uri.file(path));
      await exerciseWorkbenchBridge(report);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

async function exerciseWorkbenchBridge(report: vscode.TextDocument): Promise<void> {
  const original = report.getText();
  let snapshot: (DocumentSnapshot & { inputsVersion: number }) | undefined;
  let sync: DocumentSync | undefined;
  let local = original;
  const bridge = new WorkbenchDocument(report, {
    postMessage(message: unknown) {
      const next = hydrateSnapshot(message, snapshot);
      assert.ok(next);
      snapshot = next;
      if (sync?.receive(next, local) === "replace") local = next.source;
      return Promise.resolve(true);
    }
  });
  const subscription = vscode.workspace.onDidChangeTextDocument((event) => {
    if (event.document === report && event.contentChanges.length) bridge.changed();
  });
  try {
    bridge.receive({ type: "ready" });
    await waitFor(() => snapshot !== undefined);
    assert.ok(snapshot);
    sync = new DocumentSync(snapshot, (message) => {
      bridge.receive(message.type === "edit" && snapshot ? { ...message, inputsVersion: snapshot.inputsVersion } : message);
    });
    local += "\n| Workbench bridge |";
    sync.flush(local);
    await waitFor(() => sync?.snapshot.source === local);
    assert.equal(report.getText(), local);
    sync.requestSave(local);
    await waitFor(() => !report.isDirty);
    assert.equal(new TextDecoder().decode(await vscode.workspace.fs.readFile(report.uri)), local);
    await replaceNativeDocument(report, original);
    await waitFor(() => local === original);
    assert.equal(await report.save(), true);
  } finally {
    subscription.dispose();
    bridge.dispose();
  }
}

async function replaceNativeDocument(report: vscode.TextDocument, source: string): Promise<void> {
  const edit = new vscode.WorkspaceEdit();
  edit.replace(report.uri, fullDocumentRange(report), source);
  assert.equal(await vscode.workspace.applyEdit(edit), true);
}

async function runExternalSourceCase(workspace: vscode.WorkspaceFolder): Promise<void> {
  await runCase("handles external refresh and traversal denial in a controlled workspace", async () => {
    const externalUri = vscode.Uri.joinPath(workspace.uri, "external.cel");
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(externalUri));
    await vscode.commands.executeCommand("cello.openPreview");
    await waitFor(() => findPreviewTab("Preview external.cel") !== undefined);

    const dependencyUri = vscode.Uri.joinPath(workspace.uri, "data", "imported.csv");
    const originalDependency = await vscode.workspace.fs.readFile(dependencyUri);
    try {
      await vscode.workspace.fs.writeFile(dependencyUri, new TextEncoder().encode("Name\nUpdated\n"));
      await delay(400);
      assert.ok(findPreviewTab("Preview external.cel"));
      assert.deepEqual(vscode.languages.getDiagnostics(externalUri), []);
    } finally {
      await vscode.workspace.fs.writeFile(dependencyUri, originalDependency);
      await closeTab(findPreviewTab("Preview external.cel"));
    }

    const traversalUri = vscode.Uri.joinPath(workspace.uri, "traversal.cel");
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(traversalUri));
    await vscode.commands.executeCommand("cello.openPreview");
    await waitFor(() => findPreviewTab("Preview traversal.cel") !== undefined);
    assert.ok(findPreviewTab("Preview traversal.cel"), "Traversal input must fail inside the preview instead of crashing the host.");
    await closeTab(findPreviewTab("Preview traversal.cel"));
  });
}

async function runSymlinkDenialCase(workspace: vscode.WorkspaceFolder): Promise<void> {
  await runCase("denies an external source reached through a workspace symlink", async () => {
    const outsideDirectory = mkdtempSync(join(tmpdir(), "cello-vscode-host-"));
    const outsideSource = join(outsideDirectory, "outside.csv");
    const linkUri = vscode.Uri.joinPath(workspace.uri, "data", "outside-link.csv");
    try {
      writeFileSync(outsideSource, "name,value\noutside,1\n");
      symlinkSync(outsideSource, linkUri.fsPath);

      const documentUri = vscode.Uri.joinPath(workspace.uri, "symlink.cel");
      const document = await vscode.workspace.openTextDocument(documentUri);
      await vscode.window.showTextDocument(document);
      await waitFor(() =>
        vscode.languages.getDiagnostics(document.uri).some((diagnostic) => diagnostic.severity === vscode.DiagnosticSeverity.Error && diagnostic.message.includes("outside"))
      );
      await vscode.commands.executeCommand("cello.openPreview");
      await waitFor(() => findPreviewTab("Preview symlink.cel") !== undefined);
      await closeTab(findPreviewTab("Preview symlink.cel"));
    } finally {
      if (existsSync(linkUri.fsPath)) {
        unlinkSync(linkUri.fsPath);
      }
      rmSync(outsideDirectory, { recursive: true, force: true });
    }
  });
}

async function runCase(name: string, testCase: () => Promise<void>): Promise<void> {
  process.stdout.write(`  extension host: ${name} ... `);
  await testCase();
  process.stdout.write("passed\n");
}

function fullDocumentRange(document: vscode.TextDocument): vscode.Range {
  return new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length));
}

function findPreviewTab(label: string): vscode.Tab | undefined {
  return vscode.window.tabGroups.all.flatMap((group) => group.tabs).find((tab) => tab.label === label);
}

async function closeTab(tab: vscode.Tab | undefined): Promise<void> {
  if (tab) {
    await vscode.window.tabGroups.close(tab);
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error("Timed out waiting for the extension host.");
    }
    await delay(25);
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, milliseconds);
  });
}
