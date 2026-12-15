import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync, appendFileSync } from "node:fs";
import { createNativeWorkbook } from "./fixtures.mjs";
const results = [];
for (const sheets of [1, 4, 16]) {
  const source = Array.from({ length: sheets }, (_, i) => createNativeWorkbook({ rows: 250, columns: 12 }).replace(/^@sheet[^\r\n]*/, "@sheet Sheet" + i)).join("\n\n");
  const next = source.replace(/^\|([^|\r\n]*)\|/m, "| 9001 |");
  assert.notEqual(source, next);
  const r = spawnSync("packages/core-rust/target/release/cello-incremental", [], { input: JSON.stringify([source, next]), encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  const data = JSON.parse(r.stdout);
  assert.equal(data.sheets, sheets);
  assert.equal(data.averageParsedSheets, 1);
  results.push(data);
}
writeFileSync("native-results/incremental.json", JSON.stringify(results, null, 2));
const lines = ["", "## sheet-granularity incremental parser", "", "| Sheets | Full parse ms | Incremental ms | Sheets reparsed |", "| ---: | ---: | ---: | ---: |"];
for (const r of results) lines.push(`| ${r.sheets} | ${r.fullMs.toFixed(3)} | ${r.incrementalMs.toFixed(3)} | ${r.averageParsedSheets} |`);
const summary = lines.join("\n") + "\n";
console.log(summary);
appendFileSync("native-results/summary.md", summary);
