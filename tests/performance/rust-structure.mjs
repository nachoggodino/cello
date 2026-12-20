import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { createNativeTestSession } from "./native-editor.mjs";
import { createNativeWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host = await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm"));
const cases = [
  { name: "defaults", source: "@sheet S\n@header | A |\n@defaults | 1 |\n| |" },
  { name: "append", source: "@sheet S\n@header | A | B |\n| 1 | 2 |" },
  { name: "insert", source: "@sheet S\r\n@header | A | B |\r\n| 😀 | 2 |\r\n// preserve\r\n| 3 | 4 |", after: 1 },
  { name: "multi-sheet", source: "@sheet A\n| 1 |\n\n@sheet B\n| 2 |", after: 0 },
  { name: "empty-sheet", source: "@sheet A" },
  { name: "formulas", source: "@sheet S\n@header | Qty | Total |\n| 2 | =Qty*2 |\n| 3 | =SUM(Total) |", after: 1 },
  { name: "horizontal-merge", source: "@sheet S\n| One | < |\n| Two | 2 |" },
  { name: "nondefault-view", source: "@sheet S\n@view V | @sort asc |\n| 1 |" },
  { name: "foreign-neighbor", source: "@sheet S\n| 1 |\n@sheet Data [csv]\nName,Value\nfoo,1" }
];
for (const { name, source, after } of cases)
  for (const layout of ["compact", "pretty"]) {
    const editor = createNativeTestSession({ source, sourceLayout: layout });
    const rs = host.open(source);
    try {
      const command = { type: "add-row", sheetIndex: 0, ...(after === undefined ? {} : { afterRowIndex: after }) };
      const expected = editor.execute(command);
      assert.equal(expected.ok, true, name + expected.message);
      assert.equal(rs.insertRow(0, 0, after, layout), true, name);
      assert.equal(rs.source(), expected.source, name + " " + layout);
      assert.equal(rs.revision, 1);
      assert.equal(rs.insertRow(0, 0, after, layout), false);
      assert.equal(rs.undo(1), true);
      assert.equal(rs.source(), source);
      assert.equal(rs.redo(2), true);
      assert.equal(rs.source(), expected.source);
    } finally {
      editor.dispose();
      rs.close();
    }
  }
{
  const source = "@sheet S [csv]\na,b\n1,2";
  const rs = host.open(source);
  try {
    assert.equal(rs.insertRow(0, 0), false);
    assert.equal(rs.revision, 0);
    assert.equal(rs.source(), source);
  } finally {
    rs.close();
  }
}
{
  const source = "@sheet S\n| 1 |\n| ^ |";
  const rs = host.open(source);
  const editor = createNativeTestSession({ source, sourceLayout: "compact" });
  try {
    const expected = editor.execute({ type: "add-row", sheetIndex: 0, afterRowIndex: 0 });
    assert.equal(expected.ok, true, expected.message);
    assert.equal(rs.insertRow(0, 0, 0), true);
    assert.equal(rs.revision, 1);
    assert.equal(rs.source(), expected.source);
    assert.equal(rs.undo(1), true);
    assert.equal(rs.source(), source);
  } finally {
    editor.dispose();
    rs.close();
  }
}
const results = [];
for (const [name, shape] of Object.entries(PERFORMANCE_SCENARIOS)) {
  const source = createNativeWorkbook(shape);
  const editor = createNativeTestSession({ source, sourceLayout: "compact" });
  const rs = host.open(source);
  try {
    const timings = { editor: [], rust: [] };
    for (let i = 0; i < 15; i++) {
      let t = performance.now();
      const expected = editor.execute({ type: "add-row", sheetIndex: 0, afterRowIndex: 1 });
      timings.editor.push(performance.now() - t);
      assert.equal(expected.ok, true, expected.message);
      t = performance.now();
      assert.equal(rs.insertRow(rs.revision, 0, 1), true);
      timings.rust.push(performance.now() - t);
      assert.equal(rs.source(), expected.source);
      assert.equal(editor.undo("visual"), true);
      assert.equal(rs.undo(rs.revision), true);
    }
    const p50 = (a) => a.slice(3).sort((a, b) => a - b)[5];
    results.push({ name, cells: shape.rows * shape.columns, editor: p50(timings.editor), rust: p50(timings.rust) });
  } finally {
    editor.dispose();
    rs.close();
  }
}
writeFileSync("native-results/structure.json", JSON.stringify(results, null, 2));
const lines = ["", "## source-preserving row insertion", "", "| Cells | Public session p50 ms | Direct ABI p50 ms |", "| ---: | ---: | ---: |"];
for (const r of results) lines.push(`| ${r.cells} | ${r.editor.toFixed(3)} | ${r.rust.toFixed(3)} |`);
const summary = lines.join("\n") + "\n";
console.log(summary);
appendFileSync("native-results/summary.md", summary);
