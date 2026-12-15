import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createNativeTestSession } from "./native-editor.mjs";
import { createNativeWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";

const binary = resolve("packages/core-rust/target/release/cello-batch");
const commands = (edits) => ({
  type: "batch",
  commands: edits.map(({ sheet, row, col, replacement }) => ({
    type: "update-cell",
    address: { sheetIndex: sheet, rowIndex: row, colIndex: col },
    source: replacement,
    mode: "content"
  }))
});
const makeEdits = (count, replacement) => Array.from({ length: count }, (_, i) => ({ sheet: 0, row: i + 1, col: 0, replacement }));
const host = await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm"));
const cases = [
  [
    "unicode",
    "@sheet S\r\n@header | A | B |\r\n| 😀 | 2 |\r\n// preserve\r\n| 3 | 4 |",
    [
      { sheet: 0, row: 1, col: 0, replacement: "é" },
      { sheet: 0, row: 2, col: 1, replacement: "9" }
    ]
  ],
  [
    "multi-sheet",
    "@sheet A\n| 1 |\n\n@sheet B\n| 2 |",
    [
      { sheet: 0, row: 0, col: 0, replacement: "10" },
      { sheet: 1, row: 0, col: 0, replacement: "20" }
    ]
  ]
];
for (const [name, source, edits] of cases)
  for (const layout of ["compact", "pretty"]) {
    const editor = createNativeTestSession({ source, sourceLayout: layout });
    const rs = host.open(source);
    try {
      const expected = editor.execute(commands(edits));
      assert.equal(expected.ok, true, expected.message);
      assert.equal(rs.batch(0, edits, layout), true, name);
      assert.equal(rs.source(), expected.source, name);
      assert.equal(rs.revision, 1);
      assert.equal(rs.batch(1, [edits[0], edits[0]], layout), false);
      assert.equal(rs.batch(1, [edits[0], { ...edits[1], replacement: "^" }], layout), false);
      assert.equal(rs.source(), expected.source);
      assert.equal(rs.revision, 1);
      assert.equal(rs.undo(0), false);
      assert.equal(rs.undo(1), editor.undo("visual"));
      assert.equal(rs.source(), editor.getSnapshot().source);
      assert.equal(rs.revision, 2);
      assert.equal(rs.redo(2), editor.redo("visual"));
      assert.equal(rs.source(), editor.getSnapshot().source);
      assert.equal(rs.revision, 3);
      assert.equal(rs.batch(3, edits, layout), true);
      assert.equal(rs.revision, 3);
    } finally {
      editor.dispose();
      rs.close();
    }
  }
const temp = mkdtempSync(join(tmpdir(), "cello-batch-"));
function measure(executable, args, source) {
  const time = join(temp, "time.txt");
  const result = spawnSync("/usr/bin/time", ["-f", "%M %U %S", "-o", time, executable, ...args], { input: source, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  const [rssKiB, user, sys] = readFileSync(time, "utf8").trim().split(/\s+/).map(Number);
  return { ...JSON.parse(result.stdout), rssKiB, cpuSeconds: user + sys };
}
const results = [];
try {
  for (const [name, shape] of Object.entries({ ...PERFORMANCE_SCENARIOS, stress: { rows: 6250, columns: 16 } })) {
    const source = createNativeWorkbook(shape);
    const count = Math.min(shape.rows, 100);
    const edits = makeEdits(count, "101");
    const rs = host.open(source);
    try {
      assert.equal(rs.batch(0, edits), true);
      assert.equal(rs.revision, 1);
      assert.equal(rs.undo(1), true);
      assert.equal(rs.source(), source);
    } finally {
      rs.close();
    }
    results.push({ name, cells: shape.rows * shape.columns, count, rust: measure(binary, [String(count)], source) });
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
writeFileSync("native-results/batch.json", JSON.stringify({ results }, null, 2));
const lines = ["", "## Atomic scalar batches and visual history", "", "| Cells | Edits | Native CLI p50 ms | CLI peak RSS MiB |", "| ---: | ---: | ---: | ---: |"];
for (const { cells, count, rust } of results) lines.push(`| ${cells} | ${count} | ${rust.p50.toFixed(3)} | ${(rust.rssKiB / 1024).toFixed(1)} |`);
const summary = lines.join("\n") + "\n";
console.log(summary);
appendFileSync("native-results/summary.md", summary);
