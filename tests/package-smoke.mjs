import { createCelloRuntime } from "@nachoggodino/cello";
import { createEditorRuntime, createPersistedEditorCommand, parsePersistedEditorCommand } from "@nachoggodino/cello/editor-core";
import { CelloHtmlPreview, CelloSourceEditor, CelloVisualEditor, CelloWorkbench, useEditorSession } from "@nachoggodino/cello/editor-react";
import * as cello from "@nachoggodino/cello";
import * as editorCore from "@nachoggodino/cello/editor-core";
import assert from "node:assert/strict";

assert.deepEqual(Object.keys(cello).sort(), ["DIAGNOSTIC_CODES", "createCelloRuntime"]);
assert.deepEqual(Object.keys(editorCore).sort(), ["EDITOR_COMMAND_SCHEMA_VERSION", "createEditorRuntime", "createPersistedEditorCommand", "parsePersistedEditorCommand"]);

const persisted = createPersistedEditorCommand({ type: "add-sheet" });
if (!parsePersistedEditorCommand(persisted).ok) {
  throw new Error("editor-core package smoke failed: persisted command contract is unavailable.");
}

if (typeof CelloVisualEditor !== "function") {
  throw new Error("editor-react package smoke failed: CelloVisualEditor is not exported.");
}

if (typeof CelloSourceEditor !== "function" || typeof CelloHtmlPreview !== "function" || typeof CelloWorkbench !== "function" || typeof useEditorSession !== "function") {
  throw new Error("editor-react package smoke failed: session-backed views are not exported.");
}

// The published entry initializes the same Rust engine without a Cargo install
// in the consumer, while HyperFormula remains the formula evaluator.
const { readFileSync } = await import("node:fs");
const bytes = readFileSync(new URL(import.meta.resolve("@nachoggodino/cello/cello-core.wasm")));
const runtime = await createCelloRuntime(bytes);
const editorRuntime = await createEditorRuntime(bytes);
const source = "@sheet S\n@header | A | B |\n| 2 | =A*3 |";
assert.equal(runtime.parse(source).sheets[0].rows[1].cells[0].value, 2);
assert.deepEqual(runtime.parseDocument(source).workbook, runtime.parse(source));
assert.equal(runtime.formatSource(source), "@sheet S\n@header |A|B|\n|2|=A*3|");
assert.match(await runtime.render(source, { nonce: "package", interactive: false }), />6<\/span>/);
assert.equal((await runtime.validate(source)).valid, true);
assert.equal((await runtime.evaluate(source)).sheets[0].rows[1].cells[1].computed, 6);
const { session, dispose } = editorRuntime.createEditorSession({ source });
try {
  assert.equal(session.filterValid(">1"), true);
  assert.equal(session.filterValid(">abc"), false);
  assert.equal(session.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: "9", mode: "content" }).ok, true);
  assert.equal(session.undo("visual"), true);
  assert.equal(session.getSnapshot().source, source);
} finally {
  dispose();
}

const externalSource = "@sheet Sales [csv]\n-> ./sales.csv\n@sheet Report\n| =SUM(Sales!amount[*]) |";
let reads = 0;
const externalOptions = {
  baseDir: "/workspace",
  readExternalSource(path, context) {
    reads++;
    assert.equal(path, "./sales.csv");
    assert.equal(context.resolvedPath, "/workspace/sales.csv");
    return "amount\n2\n3\n";
  }
};
const imported = runtime.parseDocument(externalSource, externalOptions);
assert.equal(imported.dependencies.length, 1);
assert.equal(imported.workbook.sheets[0].rows[1].cells[0].value, 2);
assert.equal(reads, 1);
assert.equal((await runtime.evaluate(externalSource, externalOptions)).sheets[1].rows[0].cells[0].computed, 5);
assert.equal(reads, 2);
assert.equal((await runtime.validate(externalSource, externalOptions)).valid, true);
assert.equal(reads, 3);
assert.match(await runtime.render(externalSource, { ...externalOptions, nonce: "external", interactive: false }), />5<\/span>/);
assert.equal(reads, 4);

const ranged = "@sheet S\r\n| 😀 | 2 |\r\n// preserve\r\n| 3 | 4 |";
for (const layout of ["compact", "pretty"]) {
  const range = { start: ranged.indexOf("😀"), end: ranged.indexOf("😀") + 2 };
  const formatted = runtime.formatSource(ranged, { layout, range });
  assert.ok(formatted.includes("😀"));
  assert.ok(formatted.endsWith("// preserve\r\n| 3 | 4 |"));
}
const ambiguous = "@sheet A\n| 1 |\n@sheet A\n| 2 |";
assert.throws(() => runtime.parse(ambiguous, { strict: true }), /Parse error:/);
await assert.rejects(runtime.evaluate(ambiguous, { strict: true }), /Parse error:/);
await assert.rejects(runtime.validate(ambiguous, { strict: true }), /Parse error:/);
await assert.rejects(runtime.render(ambiguous, { strict: true }), /Parse error:/);
const pending = runtime.prepareValidation(externalSource, externalOptions);
assert.equal(pending.requiresEvaluation, true);
assert.equal(reads, 5);
assert.deepEqual(pending.diagnostics, []);
assert.equal((await pending.finish()).valid, true);
assert.equal(pending.finish(), pending.finish());
assert.equal(reads, 5);
assert.equal(runtime.prepareValidation("@sheet Literal\n| 2 |").requiresEvaluation, false);

const malformedCsv = '@sheet Data [csv]\nname,amount\n"Ana, Luis,12\nMadrid,5';
assert.equal(runtime.parseDocument(malformedCsv).workbook.diagnostics[0].code, "foreign-format-error");
assert.throws(() => runtime.parse(malformedCsv, { strict: true }), /Unclosed quoted field/);
assert.equal((await runtime.validate(malformedCsv)).valid, false);

const failedSources = "@sheet Missing [csv]\n-> missing.csv\n@sheet Good [csv]\n-> good.csv\n@sheet Report\n| =SUM(Good!amount[*]) |";
let failedReads = 0;
const failedOptions = {
  baseDir: "/workspace",
  readExternalSource(path) {
    failedReads++;
    if (path === "missing.csv") throw new Error("File not found");
    return "amount\n2\n3\n";
  }
};
assert.equal(runtime.parseDocument(failedSources, failedOptions).dependencies.length, 1);
assert.equal(failedReads, 2);
const failedValidation = runtime.prepareValidation(failedSources, failedOptions);
assert.equal(failedReads, 4);
assert.equal(failedValidation.diagnostics[0].code, "external-source-error");
assert.equal((await failedValidation.finish()).valid, false);
assert.equal(failedReads, 4);
assert.equal(runtime.parseDocument(failedSources).workbook.diagnostics.filter((d) => d.code === "external-source-error").length, 2);
assert.throws(() => runtime.parse(failedSources, { strict: true }), /This host did not provide external-source file access/);

const invalidThenValid = "@sheet Invalid [csv]\n-> https://example.invalid/data.csv\n-> bad.cel\n@sheet Valid [csv]\n-> good.csv\n@sheet Report\n| =SUM(Valid!amount[*]) |";
let validOnly = 0;
const validOptions = {
  baseDir: "/workspace",
  readExternalSource(path) {
    assert.equal(path, "good.csv");
    validOnly++;
    return "amount\n2\n3\n";
  }
};
assert.equal(runtime.parseDocument(invalidThenValid, validOptions).dependencies.length, 1);
assert.equal(validOnly, 1);
assert.equal((await runtime.evaluate(invalidThenValid, validOptions)).sheets[2].rows[0].cells[0].computed, 5);
assert.equal(validOnly, 2);

// Configured native parse/open must preserve the same workbook and limits.
for (const [source, options] of [
  ["| 1 |\n@sheet Explicit\n| 2 |", { anonymousSheetName: "Custom" }],
  ['@sheet Data [json]\n[{"id":1},{"id":2}]', { externalLimits: { maxRows: 2 } }],
  ["@sheet Data [csv]\n-> data.csv\n@sheet Local\n| 4 |", { externalLimits: { maxCells: 3 }, readExternalSource: () => "a,b\n1,2" }]
]) {
  const parsed = runtime.parseDocument(source, options);
  assert.ok(parsed.workbook.sheets.length);
  assert.equal((await runtime.evaluate(source, options)).sheets.length, parsed.workbook.sheets.length);
  const validation = await runtime.validate(source, options);
  assert.deepEqual(validation.diagnostics, parsed.workbook.diagnostics);
  assert.equal(validation.valid, !parsed.workbook.diagnostics.some((d) => d.severity === "error"));
}

// Runtime boundaries reject invalid UTF-16 rather than substituting a
// different semantic implementation or silently replacing code units.
assert.throws(() => runtime.parseDocument("\ud800"), /ill-formed UTF-16/);
await assert.rejects(runtime.evaluate("\ud800"), /ill-formed UTF-16/);
await assert.rejects(runtime.validate("\ud800"), /ill-formed UTF-16/);
await assert.rejects(runtime.render("\ud800"), /ill-formed UTF-16/);
const oversized = "@sheet Data [csv]\n-> data.csv\n@sheet Local\n| 4 |";
const bounded = runtime.parseDocument(oversized, { externalLimits: { maxBytes: 20 * 1024 * 1024 }, readExternalSource: () => "a".repeat(10 * 1024 * 1024 + 1) });
assert.equal(bounded.workbook.diagnostics[0].code, "external-source-error");
assert.equal(bounded.workbook.sheets[1].rows[0].cells[0].value, 4);
assert.equal(bounded.dependencies.length, 0);

const customEditor = editorRuntime.createEditorSession({ source: "| 1 |", anonymousSheetName: "Custom", strict: true });
try {
  const { session: editor } = customEditor;
  assert.equal(editor.getSnapshot().document.summary.sheets[0].name, "Custom");
  assert.equal(editor.getSnapshot().document.workbook.sheets[0].name, "Custom");
  assert.equal(editor.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 0, colIndex: 0 }, source: "2", mode: "content" }).ok, true);
  assert.equal(editor.getSnapshot().document.summary.sheets[0].name, "Custom");
  assert.equal(editor.undo("visual"), true);
  assert.equal(editor.getSnapshot().source, "| 1 |");
  assert.equal(editor.getSnapshot().document.summary.sheets[0].name, "Custom");
} finally {
  customEditor.dispose();
}
assert.throws(() => editorRuntime.createEditorSession({ source: "@sheet A\n|1|\n@sheet A\n|2|", strict: true }), /Parse error:/);

const externalEditorSource = "@sheet Data [csv]\n-> data.csv\n@sheet Report\n| =SUM(Data!amount[*]) |";
let editorReads = 0,
  externalAmount = 3;
const externalEditor = editorRuntime.createEditorSession({
  source: externalEditorSource,
  baseDir: "/workspace",
  readExternalSource(path) {
    assert.equal(path, "data.csv");
    editorReads++;
    return "amount\n" + externalAmount + "\n";
  }
});
try {
  const { session: editor } = externalEditor;
  const first = editor.getSnapshot();
  assert.equal(first.document.summary.hasExternalSources, true);
  assert.equal(first.document.workbook.sheets[0].externalSource.status, "loaded");
  assert.equal(first.document.workbook.sheets[0].rows[1].cells[0].raw, "3");
  assert.equal(first.document.workbook.sheets[0].rows[1].cells[0].literalValue, 3);
  assert.ok(editor.renderBody(first.source, {}, false, false).includes("3"));
  assert.equal(editorReads, 1);
  externalAmount = 8;
  assert.equal(editor.setSource(externalEditorSource + "\n// updated").ok, true);
  const second = editor.getSnapshot();
  assert.equal(second.document.summary.hasExternalSources, true);
  assert.equal(second.document.workbook.sheets[0].rows[1].cells[0].raw, "8");
  assert.equal(first.document.workbook.sheets[0].rows[1].cells[0].raw, "3");
  assert.equal(first.document.sourceMap.sheets[0].externalSources[0].path, "data.csv");
  assert.equal(editorReads, 2);
  assert.equal(editor.setSource("@sheet Local\n| 2 |").ok, true);
  assert.equal(editor.getSnapshot().document.summary.hasExternalSources, false);
} finally {
  externalEditor.dispose();
}

let formatReads = 0;
const externalFormatting = editorRuntime.createEditorSession({
  source: externalEditorSource,
  baseDir: "/workspace",
  readExternalSource() {
    return "amount\n" + (++formatReads === 1 ? 8 : 99) + "\n";
  }
});
try {
  const result = externalFormatting.session.format("compact");
  assert.equal(result.ok, true, result.message);
  assert.equal(result.source, runtime.formatSource(externalEditorSource, { layout: "compact" }));
  assert.equal(result.document.summary.hasExternalSources, true);
  assert.equal(result.document.workbook.sheets[0].rows[1].cells[0].raw, "8");
  assert.equal(formatReads, 1);
} finally {
  externalFormatting.dispose();
}

let mutationReads = 0;
const externalMutation = editorRuntime.createEditorSession({
  source: "@sheet Data [csv]\n-> data.csv\n@sheet Local\n| 1 | 2 |",
  baseDir: "/workspace",
  readExternalSource() {
    return "amount\n" + (++mutationReads === 1 ? 8 : 99) + "\n";
  }
});
try {
  const { session: editor } = externalMutation;
  const initial = editor.getSnapshot();
  const scalar = editor.execute({ type: "update-cell", address: { sheetIndex: 1, rowIndex: 0, colIndex: 0 }, source: "3", mode: "content" });
  assert.equal(scalar.ok, true, scalar.message);
  assert.equal(scalar.document.workbook.sheets[1].rows[0].cells[0].raw, "3");
  const formula = editor.execute({ type: "update-cell", address: { sheetIndex: 1, rowIndex: 0, colIndex: 1 }, source: "=SUM(Data!amount[*])", mode: "raw" });
  assert.equal(formula.ok, true, formula.message);
  assert.equal(formula.document.workbook.sheets[1].rows[0].cells[1].raw, "=SUM(Data!amount[*])");
  const rejected = editor.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: "9", mode: "content" });
  assert.equal(rejected.ok, false);
  assert.equal(editor.getSnapshot().source, formula.source);
  assert.equal(formula.document.workbook.sheets[0].rows[1].cells[0].raw, "8");
  assert.equal(initial.document.workbook.sheets[1].rows[0].cells[0].raw, "1");
  const compound = editor.execute({
    type: "batch",
    commands: [
      { type: "update-cell", address: { sheetIndex: 1, rowIndex: 0, colIndex: 0 }, source: "4", mode: "content" },
      { type: "add-row", sheetIndex: 1, afterRowIndex: 0 }
    ]
  });
  assert.equal(compound.ok, true, compound.message);
  assert.equal(compound.document.workbook.sheets[1].rows.length, 2);
  assert.equal(compound.document.workbook.sheets[1].rows[0].cells[0].raw, "4");
  assert.equal(compound.document.workbook.sheets[0].rows[1].cells[0].raw, "8");
  assert.equal(editor.getSnapshot().histories.visual.undoDepth, 3);
  assert.equal(editor.undo("visual"), true);
  assert.equal(editor.getSnapshot().source, formula.source);
  assert.equal(editor.getSnapshot().document.workbook.sheets[0].rows[1].cells[0].raw, "8");
  assert.equal(editor.redo("visual"), true);
  assert.equal(editor.getSnapshot().source, compound.source);
  assert.equal(editor.getSnapshot().document.workbook.sheets[0].rows[1].cells[0].raw, "8");
  assert.equal(mutationReads, 1);
} finally {
  externalMutation.dispose();
}
