import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { createNativeTestSession } from "./native-editor.mjs";
import { createNativeWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host = await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm"));
const results = [];
for (const [name, shape] of Object.entries({ ...PERFORMANCE_SCENARIOS, stress: { rows: 6250, columns: 16 } })) {
  const source = host.formatSource(createNativeWorkbook(shape), "compact");
  const editor = createNativeTestSession({ source, sourceLayout: "compact" });
  const session = host.open(source);
  const snapshots = [];
  try {
    for (let i = 0; i < 35; i++) {
      const replacement = i % 2 === 0 ? "101" : "102";
      snapshots.push(editor.getSnapshot().source);
      const result = editor.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: replacement, mode: "content" });
      assert.equal(result.ok, true, result.message);
      assert.equal(session.edit(session.revision, 0, 1, 0, replacement), true);
      assert.equal(session.source(), result.source);
    }
    const before = session.historyBytes();
    const snapshotUtf8Bytes = snapshots.reduce((n, s) => n + Buffer.byteLength(s), 0);
    for (let i = 0; i < 35; i++) {
      assert.equal(session.undo(session.revision), editor.undo("visual"));
      assert.equal(session.source(), editor.getSnapshot().source);
    }
    assert.equal(session.source(), source);
    assert.equal(session.historyBytes(), before);
    for (let i = 0; i < 35; i++) {
      assert.equal(session.redo(session.revision), editor.redo("visual"));
      assert.equal(session.source(), editor.getSnapshot().source);
    }
    assert.equal(session.historyBytes(), before);
    results.push({ name, cells: shape.rows * shape.columns, edits: 35, snapshotUtf8Bytes, deltaUtf8Bytes: before });
  } finally {
    editor.dispose();
    session.close();
  }
}
// The detached host history and retained document history share the
// canonical Rust deltas, including grouped typing and revision checks.
for (const incremental of [false, true]) {
  const original = "@sheet S\n@header |A|B|\n|😀|2|";
  const editor = createNativeTestSession({ source: original, historyLimit: 2 });
  const session = host.open(original, incremental);
  try {
    assert.equal(session.setHistoryLimit(2), true);
    function parity() {
      const snapshot = editor.getSnapshot();
      assert.equal(session.source(), snapshot.source);
      assert.equal(session.revision, snapshot.revision);
      for (const mode of ["source", "visual"]) {
        const { undoDepth, redoDepth } = snapshot.histories[mode];
        assert.deepEqual(session.historyDepth(mode), { undoDepth, redoDepth });
      }
    }
    function source(value, history = "push", historyGroup) {
      const next = original.replace("😀", value);
      assert.equal(session.setSource(session.revision, next, history, historyGroup), true);
      assert.equal(editor.setSource(next, { history, historyGroup }).ok, true);
      parity();
    }
    function travel(mode, redo = false) {
      const action = redo ? "redo" : "undo";
      assert.equal(session[action](session.revision, mode), editor[action](mode));
      parity();
    }
    source("é", "push", "typing");
    source("東京", "merge", "typing");
    travel("visual");
    travel("source");
    travel("source", true);
    source("abc");
    source("def");
    source("ghi");
    travel("source");
    travel("source");
    travel("source");
    travel("source", true);
    const command = { type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: "9", mode: "content" };
    assert.equal(editor.execute(command).ok, true);
    assert.equal(session.edit(session.revision, 0, 1, 0, "9"), true);
    parity();
    travel("visual");
    travel("visual", true);
    source("abc", "push", "same");
    source("9", "merge", "same");
    travel("source");
    travel("source", true);
    assert.equal(session.setSource(0, original), false);
    assert.equal(session.setSource(session.revision, "@sheet X [csv]\n-> missing.csv"), false);
    parity();
    editor.replaceExternalSource(original);
    assert.equal(session.replace(session.revision, original), true);
    parity();
  } finally {
    editor.dispose();
    session.close();
  }
}
// Host history is independent of parser support and preserves every UTF-16
// code unit, even during incomplete source edits and grouped no-op changes.
const detached = host.open("@sheet S\n|1|");
try {
  assert.equal(detached.detachHistory(), true);
  assert.equal(detached.edit(0, 0, 0, 0, "2"), true);
  assert.equal(detached.historyBytes(), 0);
  assert.equal(detached.undo(1), false);
} finally {
  detached.close();
}
const history = host.createHistory(3);
try {
  const a = "@sheet S\n|😀|",
    b = "@sheet S\n|\ud83d",
    c = "@sheet S\n|";
  assert.equal(history.record(a, b, "source", "push", "typing"), true);
  assert.equal(history.record(b, c, "source", "merge", "typing"), true);
  assert.deepEqual(history.depth("source"), { undoDepth: 1, redoDepth: 0 });
  assert.equal(history.travel(c, "source", false), a);
  assert.equal(history.travel(a, "source", true), c);
  assert.equal(history.record(c, b, "visual"), true);
  assert.deepEqual(history.depth("source"), { undoDepth: 0, redoDepth: 0 });
  assert.equal(history.travel(b, "visual", false), c);
  assert.equal(history.travel(c, "visual", true), b);
  assert.equal(history.record(b, "", "source"), true);
  assert.equal(history.travel("", "source", false), b);
  assert.equal(history.travel(b, "source", true), "");
  history.clear();
  assert.equal(history.travel("", "source", false), undefined);
} finally {
  history.close();
}
// Check the public session's revision and grouping contract with explicit
// expected states, rather than a second JavaScript history implementation.
{
  const original = "@sheet S\n|1|",
    a = "@sheet S\n|2|",
    b = "@sheet S\n|3|";
  const editor = createNativeTestSession({ source: original, historyLimit: 3 });
  try {
    assert.equal(editor.setSource(a, { history: "push", historyGroup: "typing" }).ok, true);
    assert.equal(editor.setSource(b, { history: "merge", historyGroup: "typing" }).ok, true);
    assert.deepEqual(editor.getSnapshot().histories.source, { undoDepth: 1, redoDepth: 0, canUndo: true, canRedo: false });
    assert.equal(editor.undo("source"), true);
    assert.equal(editor.getSnapshot().source, original);
    assert.equal(editor.redo("source"), true);
    assert.equal(editor.getSnapshot().source, b);
    editor.replaceExternalSource(original);
    assert.deepEqual(editor.getSnapshot().histories.source, { undoDepth: 0, redoDepth: 0, canUndo: false, canRedo: false });
  } finally {
    editor.dispose();
  }
}
writeFileSync("native-results/history.json", JSON.stringify(results, null, 2));
const lines = [
  "",
  "## reversible source deltas",
  "",
  "Logical UTF-8 history payload, not measured JS heap or process RSS.",
  "",
  "| Cells | Edits | Full snapshots bytes | Delta bytes | Reduction |",
  "| ---: | ---: | ---: | ---: | ---: |"
];
for (const r of results)
  lines.push(`| ${r.cells} | ${r.edits} | ${r.snapshotUtf8Bytes} | ${r.deltaUtf8Bytes} | ${(100 * (1 - r.deltaUtf8Bytes / r.snapshotUtf8Bytes)).toFixed(3)}% |`);
const summary = lines.join("\n") + "\n";
console.log(summary);
appendFileSync("native-results/summary.md", summary);
