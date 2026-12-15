import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { createNativeWorkbook } from "./fixtures.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host = await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm"));
const results = [];
for (const rows of [250, 1500, 6250]) {
  const source = createNativeWorkbook({ rows, columns: 16 });
  const next = source.replace(/^\|([^|\r\n]*)\|/m, "| 9001 |");
  assert.notEqual(source, next);
  const r = spawnSync("packages/core-rust/target/release/cello-incremental", [], { input: JSON.stringify([source, next]), encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.equal(data.blocks, Math.ceil(rows / 128));
  assert.equal(data.averageParsedBlocks, 1);
  const full = host.open(source),
    incremental = host.open(source, true);
  try {
    for (const start of [0, 126, 127, 128, 255, rows - 1, rows, rows + 1].filter((n) => n <= rows + 1)) {
      assert.deepEqual(incremental.window(0, start, 40), full.window(0, start, 40));
    }
    assert.deepEqual(incremental.snapshot(), full.snapshot());
    const fullBook = full.workbook();
    assert.deepEqual(incremental.workbook(), fullBook);
    const summary = { sheets: fullBook.sheets.map(({ name, views }) => ({ name, views })), diagnostics: fullBook.diagnostics, hasExternalSources: false };
    assert.deepEqual(full.summary(), summary);
    assert.deepEqual(incremental.summary(), summary);
    assert.equal(incremental.replace(0, next), true);
    assert.throws(() => incremental.snapshot(0));
    assert.throws(() => incremental.workbook(0));
    assert.throws(() => incremental.summary(0));
    assert.equal(incremental.source(), next);
    assert.equal(incremental.window(0, 1, 1)[0].cells[0].value, 9001);
    assert.deepEqual(incremental.window(0, 2, 40), full.window(0, 2, 40));
    assert.equal(incremental.parsedBlocks, 1);
    assert.equal(incremental.revision, 1);
    assert.equal(incremental.replace(0, source), false);
    assert.equal(incremental.replace(1, "@sheet X [csv]\n-> missing.csv"), false);
    assert.equal(incremental.revision, 1);
    const expected = host.open(next);
    try {
      assert.deepEqual(incremental.window(0, 0, 40), expected.window(0, 0, 40));
    } finally {
      expected.close();
    }
    const samples = [];
    for (let i = 0; i < 35; i++) {
      const target = i % 2 ? next : source;
      const t = performance.now();
      assert.equal(incremental.replace(incremental.revision, target), true);
      incremental.window(0, 0, 40);
      if (i >= 5) samples.push(performance.now() - t);
    }
    samples.sort((a, b) => a - b);
    results.push({ ...data, rows, wasmUpdateWindowMs: samples[14] });
    // Both storage modes expose the same session, mutation and history ABI.
    const before = incremental.source();
    const rev = incremental.revision;
    assert.equal(incremental.edit(rev, 0, 1, 0, "777"), true);
    assert.equal(incremental.parsedBlocks, 0);
    assert.equal(incremental.undo(rev + 1), true);
    assert.equal(incremental.source(), before);
    assert.equal(incremental.redo(rev + 2), true);
    assert(incremental.window(0, 1, 1)[0].cells[0].raw === "777");
    const fallback = "@tone important [bold]\n" + source;
    assert.equal(incremental.replace(incremental.revision, fallback), true);
    assert.equal(incremental.parsedBlocks, 0);
    assert.equal(incremental.source(), fallback);
    assert.equal(incremental.replace(incremental.revision, source), true);
    assert.equal(incremental.parsedBlocks, data.blocks);
  } finally {
    incremental.close();
    full.close();
  }
  assert.throws(() => incremental.window(0, 0, 1));
}
// A recoverable native identity error must remain editable. Partitioning
// cannot represent cross-sheet diagnostics, so the same session uses full
// storage until the user resolves the collision.
{
  const source = "@sheet X\n@header | A |\n|1|";
  const ambiguous = source + "\n@sheet X\n@header | A |\n|2|";
  const incremental = host.open(source, true),
    full = host.open(ambiguous);
  try {
    assert.equal(incremental.replace(0, ambiguous), true);
    assert.equal(incremental.revision, 1);
    assert.equal(incremental.parsedBlocks, 0);
    assert.equal(incremental.source(), ambiguous);
    assert.deepEqual(incremental.window(0, 0, 1), full.window(0, 0, 1));
    assert.deepEqual(incremental.window(1, 0, 1), full.window(1, 0, 1));
    assert.equal(incremental.replace(1, source), true);
    assert.equal(incremental.revision, 2);
    assert.equal(incremental.parsedBlocks, 1);
  } finally {
    incremental.close();
    full.close();
  }
}
// Measure the real retained edit + viewport operation (not source replacement).
const editResults = [];
for (const rows of [250, 1500, 6250]) {
  const source = host.formatSource(createNativeWorkbook({ rows, columns: 16 }), "compact");
  const full = host.open(source),
    incremental = host.open(source, true);
  try {
    const times = { full: [], incremental: [] };
    const row = Math.min(rows, 129);
    for (let i = 0; i < 30; i++) {
      const value = String(90000 + i);
      for (const [name, session] of [
        ["full", full],
        ["incremental", incremental]
      ]) {
        const t = performance.now();
        assert.equal(session.edit(session.revision, 0, row, 0, value), true);
        session.window(0, row - 2, 40);
        if (i >= 5) times[name].push(performance.now() - t);
      }
      assert.equal(incremental.parsedBlocks, 1);
      assert.equal(incremental.source(), full.source());
      assert.deepEqual(incremental.window(0, row - 2, 40), full.window(0, row - 2, 40));
    }
    for (const session of [full, incremental]) {
      assert.equal(session.undo(session.revision), true);
      assert.equal(session.redo(session.revision), true);
    }
    assert.equal(incremental.source(), full.source());
    const p50 = (a) => a.sort((x, y) => x - y)[12];
    assert.deepEqual(incremental.snapshot(), full.snapshot());
    const snapshotTimes = { full: [], incremental: [] };
    // Sorting/filtering must preserve block storage for the next local edit.
    const rules = [{ sort: "desc", filter: ">=0" }];
    assert.deepEqual(incremental.projectCollated(0, rules), full.projectCollated(0, rules));
    assert.equal(incremental.edit(incremental.revision, 0, 1, 0, "12345"), true);
    assert.equal(full.edit(full.revision, 0, 1, 0, "12345"), true);
    assert.equal(incremental.parsedBlocks, 1);
    assert.deepEqual(incremental.projectCollated(0, rules), full.projectCollated(0, rules));
    for (let i = 0; i < 8; i++) {
      for (const [name, session] of [
        ["full", full],
        ["incremental", incremental]
      ]) {
        const t = performance.now();
        const snapshot = session.snapshot();
        if (i >= 2) snapshotTimes[name].push(performance.now() - t);
        assert.equal(snapshot.workbook.sheets[0].rows.length, rows + 1);
      }
    }
    const median = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
    editResults.push({
      rows,
      cells: rows * 16,
      fullMs: p50(times.full),
      incrementalMs: p50(times.incremental),
      fullSnapshotMs: median(snapshotTimes.full),
      incrementalSnapshotMs: median(snapshotTimes.incremental)
    });
  } finally {
    full.close();
    incremental.close();
  }
}
writeFileSync("native-results/row-blocks.json", JSON.stringify(results, null, 2));
writeFileSync("native-results/row-block-edits.json", JSON.stringify(editResults, null, 2));
const lines = [
  "",
  "## row-block incremental parsing",
  "",
  "| Rows | Blocks | Full parse ms | Incremental ms | Blocks reparsed | WASM replace + 40 rows ms |",
  "| ---: | ---: | ---: | ---: | ---: | ---: |"
];
for (const r of results)
  lines.push(`| ${r.rows} | ${r.blocks} | ${r.fullMs.toFixed(3)} | ${r.incrementalMs.toFixed(3)} | ${r.averageParsedBlocks} | ${r.wasmUpdateWindowMs.toFixed(3)} |`);
lines.push("", "## Retained compact command + viewport (WASM)", "", "| Cells | Full p50 ms | Incremental p50 ms |", "| ---: | ---: | ---: |");
for (const r of editResults) lines.push(`| ${r.cells} | ${r.fullMs.toFixed(3)} | ${r.incrementalMs.toFixed(3)} |`);
lines.push("", "## Retained full snapshot export (WASM)", "", "| Cells | Full p50 ms | Incremental p50 ms |", "| ---: | ---: | ---: |");
for (const r of editResults) lines.push(`| ${r.cells} | ${r.fullSnapshotMs.toFixed(3)} | ${r.incrementalSnapshotMs.toFixed(3)} |`);
const summary = lines.join("\n") + "\n";
console.log(summary);
appendFileSync("native-results/summary.md", summary);

for (const source of ["", "@sheet S\n@view Active [default] | @where >0 |\n|1|\n@sheet T\n|2|", "@sheet X\n|1|\n@sheet X\n|2|", "@sheet S\nnot a row\n|1|"]) {
  const full = host.open(source),
    incremental = host.open(source, true);
  try {
    const workbook = full.workbook();
    const expected = { sheets: workbook.sheets.map(({ name, views }) => ({ name, views })), diagnostics: workbook.diagnostics, hasExternalSources: false };
    assert.deepEqual(full.summary(), expected);
    assert.deepEqual(incremental.summary(), expected);
  } finally {
    full.close();
    incremental.close();
  }
}
console.log("Retained document metadata parity passed.");

// Metadata and full row windows share the canonical workbook serializer.
for (const source of [
  "@sheet S\n@header | A | B |\n|1|=A*2|\n|^|<|\n@sheet T\n@header | X |\n|7|",
  host.formatSource(createNativeWorkbook({ rows: 300, columns: 8 }), "compact") + "\n@sheet T\n@header | X |\n|7|",
  "@sheet S [csv]\nA,B\n1,2",
  ""
]) {
  const full = host.open(source),
    incremental = host.open(source, true);
  try {
    const book = full.workbook();
    const meta = {
      aliases: book.aliases,
      sheets: book.sheets.map((sheet) => ({
        sheet: { ...sheet, rows: [] },
        defaults: sheet.columns.map(() => ({ raw: "", modifiers: [] })),
        rowCount: sheet.rows.length,
        headerIndices: sheet.rows.flatMap((row, i) => (row.kind === "header" ? [i] : [])),
        hasMerges: sheet.rows.some((row) => row.cells.some((c) => c.kind.startsWith("merge-"))),
        hasVerticalMerges: sheet.rows.some((row) => row.cells.some((c) => c.kind === "merge-up"))
      }))
    };
    for (const handle of [full, incremental]) {
      assert.deepEqual(handle.visualMetadata(), meta);
      for (const [index, sheet] of book.sheets.entries()) {
        for (const start of [0, Math.min(126, sheet.rows.length), sheet.rows.length]) {
          assert.deepEqual(handle.window(index, start, 40), sheet.rows.slice(start, start + 40));
        }
      }
    }
  } finally {
    full.close();
    incremental.close();
  }
}
console.log("Canonical visual metadata, bounded rows and global source-line parity passed.");
