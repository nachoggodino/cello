import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { performance } from "node:perf_hooks";
import { parseDocument } from "../../dist/core/src/index.js";
import { createNativeWorkbook, createFormulaWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";

const binary = resolve("packages/core-rust/target/release/cello-document");
function run(executable, args, source) {
  return spawnSync(executable, args, { input: source, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
}
if (process.argv[2] === "--sample") {
  const source = readFileSync(0, "utf8");
  for (let i = 0; i < 5; i++) parseDocument(source);
  const values = [];
  let checksum = 0;
  for (let i = 0; i < 30; i++) {
    const start = performance.now();
    const book = parseDocument(source);
    values.push(performance.now() - start);
    checksum ^= book.sourceMap.sheets.length;
  }
  values.sort((a, b) => a - b);
  console.log(JSON.stringify({ p50: values[14], p95: values[28], p99: values[29], checksum }));
} else {
  const previous = JSON.parse(readFileSync("rust-experiment-results/semantic.json", "utf8"));
  const extra = {
    "unicode-crlf": "@sheet Report\r\n@header | Métrica | 😀 |\r\n| vacío | TRUE |\r\n",
    quoted: '@sheet Report\n| "TRUE" | FALSE | 1.2e3 | 2026-01-02 |',
    "formula-generated": createFormulaWorkbook(750)
  };
  const corpus = previous.passed.map((name) => ({ name, source: extra[name] ?? readFileSync(join("tests/e2e/fixtures", name), "utf8") }));
  corpus.push({ name: "omitted-cells", source: "@sheet Report\r\n@header | A | B | C |\r\n@defaults | 1 | 2 | 3 |\r\n| 😀 |\r\n| | |\r\n" });
  corpus.push({ name: "whitespace", source: "  @sheet   Report  \r\n  @header | A | B |\r\n | x |    |  \r\n" });
  function compare(source, name) {
    const result = run(binary, ["parse"], source);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), JSON.parse(JSON.stringify(parseDocument(source))), name);
  }
  for (const { name, source } of corpus) compare(source, name);
  const temporary = mkdtempSync(join(tmpdir(), "cello-document-"));
  function measure(executable, args, source) {
    const path = join(temporary, "time.txt");
    const result = run("/usr/bin/time", ["-f", "%M %U %S", "-o", path, executable, ...args], source);
    assert.equal(result.status, 0, result.stderr);
    const [rssKiB, user, system] = readFileSync(path, "utf8").trim().split(/\s+/).map(Number);
    return { ...JSON.parse(result.stdout), rssKiB, cpuSeconds: user + system };
  }
  const results = [];
  try {
    for (const [name, shape] of Object.entries({ ...PERFORMANCE_SCENARIOS, stress: { rows: 6250, columns: 16 } })) {
      const source = createNativeWorkbook(shape);
      compare(source, name);
      results.push({ name, cells: shape.rows * shape.columns, ts: measure(process.execPath, [process.argv[1], "--sample"], source), rust: measure(binary, ["bench"], source) });
    }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
  writeFileSync("rust-experiment-results/document.json", JSON.stringify({ passed: corpus.map((x) => x.name), results }, null, 2));
  const lines = [
    "", "## Phase 4: native document including source maps", "",
    `Exact ParsedCelloDocument JSON parity: ${corpus.length} corpus documents and four generated scale fixtures.`,
    "", "| Cells | TS p50 ms | Rust p50 ms | Speedup | TS peak RSS MiB | Rust peak RSS MiB | TS CPU s | Rust CPU s |",
    "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
  ];
  for (const { cells, ts, rust } of results) lines.push(`| ${cells} | ${ts.p50.toFixed(3)} | ${rust.p50.toFixed(3)} | ${(ts.p50 / rust.p50).toFixed(2)}x | ${(ts.rssKiB / 1024).toFixed(1)} | ${(rust.rssKiB / 1024).toFixed(1)} | ${ts.cpuSeconds.toFixed(3)} | ${rust.cpuSeconds.toFixed(3)} |`);
  const summary = lines.join("\n") + "\n";
  console.log(summary);
  appendFileSync("rust-experiment-results/summary.md", summary);
}
