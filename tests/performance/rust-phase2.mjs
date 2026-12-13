import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { gzipSync } from "node:zlib";
import { join, resolve } from "node:path";
import { formatSource, parseDocument } from "../../dist/core/src/index.js";
import { createNativeWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";
import { formatPlain } from "./rust-equivalent.mjs";
import { makeFormatter } from "./rust-wasm-host.mjs";
import { chromium } from "@playwright/test";

const wasmBytes = readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm");
const native = resolve("packages/core-rust/target/release/cello-core-experiment");
const scanner = resolve("packages/core-rust/target/release/cello-scan");
const scenarios = { ...PERFORMANCE_SCENARIOS, stress: { rows: 6250, columns: 16 } };
const fixtures = Object.entries(scenarios).map(([name, shape]) => ({ name, cells: shape.rows * shape.columns, source: createNativeWorkbook(shape) }));
const host = await makeFormatter(wasmBytes);
const cases = [
  "@sheet Report\n@header | A | B |\n| 1 | 22 |",
  "// keep\r\n@sheet Report\r\n| 1 | 2 |\r\n",
  "@sheet Report\n| alpha | 22 |\n// keep\n| beta | 3 |\n"
];
for (const source of [...cases, ...fixtures.map((fixture) => fixture.source)]) {
  for (const layout of ["compact", "pretty"]) {
    const expected = formatSource(source, { layout });
    assert.equal(formatPlain(source, layout), expected);
    assert.equal(host.formatSource(source, layout), expected);
    assert.equal(host.formatSource(expected, layout), expected);
  }
}
for (const source of ["@sheet Report [csv]\na,b", "@sheet Report\n| =SUM(A1) |", "@sheet Report\n@defaults | 0 |"]) {
  assert.throws(() => host.formatSource(source, "pretty"));
  assert.throws(() => formatPlain(source, "pretty"));
}

let checkedRows = 0;
let checkedCells = 0;
const corpus = ["tests/e2e/fixtures", "docs/examples"].flatMap((dir) =>
  readdirSync(dir).filter((name) => name.endsWith(".cel")).map((name) => ({ name: join(dir, name), source: readFileSync(join(dir, name), "utf8") }))
);
corpus.push({ name: "unicode-crlf", source: "@sheet Métricas\r\n@header | 😀 | é |\r\n| vacío | |\r\n" });
for (const { name, source } of corpus) {
  const scanned = spawnSync(scanner, [], { input: source, encoding: "utf8" });
  assert.equal(scanned.status, 0, scanned.stderr);
  const lines = scanned.stdout.trimEnd().split("\n").map((line) => line.split(" ").map(Number));
  // Check every lexical line, including blank lines, against JS UTF-16 offsets.
  let start = 0;
  const expectedLines = source.split("\n").map((raw) => {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const pipes = [];
    for (let i = 0; i < line.length; i++) if (line[i] === "|") pipes.push(start + i);
    const expected = [start, start + line.length, ...pipes];
    start += raw.length + 1;
    return expected;
  });
  assert.deepEqual(lines, expectedLines, name);
  for (const sheet of parseDocument(source).sourceMap.sheets) {
    if (sheet.format.kind !== "cello") continue;
    for (const row of [...sheet.rows, ...(sheet.defaults ? [sheet.defaults] : [])]) {
      const [start, end, ...pipes] = lines[row.line - 1];
      assert.deepEqual(row.lineSpan, { start, end }, name);
      const explicit = row.cells.filter((cell) => cell.sourceKind !== "omitted");
      for (const [index, cell] of explicit.entries()) {
        assert.deepEqual(cell.tokenSpan, { start: pipes[index] + 1, end: pipes[index + 1] }, name);
        checkedCells++;
      }
      checkedRows++;
    }
  }
}

function measure(fn, source) {
  for (let i = 0; i < 5; i++) fn(source, "pretty");
  const values = [];
  for (let i = 0; i < 30; i++) {
    const start = performance.now();
    const result = fn(source, "pretty");
    values.push(performance.now() - start);
    if (!result.length) throw new Error("empty result");
  }
  values.sort((a, b) => a - b);
  return { p50: values[14], p95: values[28], p99: values[29] };
}

const nodeRows = fixtures.map(({ name, cells, source }) => {
  const proc = spawnSync(native, ["bench", "pretty", "30"], { input: source, encoding: "utf8" });
  assert.equal(proc.status, 0, proc.stderr);
  return { name, cells, native: JSON.parse(proc.stdout), equivalentJS: measure(formatPlain, source), wasm: measure(host.formatSource, source), wasmMemoryBytes: host.memoryBytes() };
});

// Exercise the real browser engine, including UTF-8 conversion and output copying.
const browser = await chromium.launch({ headless: true });
let browserResult;
try {
  const page = await browser.newPage();
  const hostCode = readFileSync("tests/performance/rust-wasm-host.mjs", "utf8").replace("export async function", "async function");
  const jsCode = readFileSync("tests/performance/rust-equivalent.mjs", "utf8").replace("export function", "function");
  browserResult = await page.evaluate(async ({ bytes, hostCode, jsCode, measureCode, fixtures }) => {
    const build = new Function(hostCode + "\n" + jsCode + "\n" + measureCode + "\nreturn { makeFormatter, formatPlain, measure };");
    const { makeFormatter, formatPlain, measure } = build();
    const host = await makeFormatter(new Uint8Array(bytes));
    const rows = fixtures.map(({ name, cells, source, expected }) => {
      if (host.formatSource(source, "pretty") !== expected || formatPlain(source, "pretty") !== expected) throw new Error("browser parity failed");
      return { name, cells, equivalentJS: measure(formatPlain, source), wasm: measure(host.formatSource, source), wasmMemoryBytes: host.memoryBytes() };
    });
    return { initializationMs: host.initializationMs, rows };
  }, { bytes: [...wasmBytes], hostCode, jsCode, measureCode: measure.toString(), fixtures: fixtures.map((fixture) => ({ ...fixture, expected: formatSource(fixture.source, { layout: "pretty" }) })) });
} finally {
  await browser.close();
}
const report = { wasmBytes: wasmBytes.length, wasmGzipBytes: gzipSync(wasmBytes).length, nodeInitializationMs: host.initializationMs, lexicalParity: { files: corpus.length, rows: checkedRows, cells: checkedCells }, nodeRows, browser: browserResult };
writeFileSync("rust-experiment-results/phase2.json", JSON.stringify(report, null, 2));
const lines = [
  "",
  "## Phase 2: equivalent algorithms and WASM (Pretty, p50 ms)",
  "",
  `Lexical parity: ${corpus.length} documents, ${checkedRows} native rows, ${checkedCells} explicit cell token spans. Not semantic AST parity.`,
  `WASM: ${report.wasmBytes} bytes raw, ${report.wasmGzipBytes} gzip; Node init ${report.nodeInitializationMs.toFixed(3)} ms; Chromium init ${browserResult.initializationMs.toFixed(3)} ms.`,
  "",
  "| Cells | Native Rust | Node JS equivalent | Node WASM | Chromium JS equivalent | Chromium WASM | Chromium WASM pages MiB |",
  "| ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
];
for (const [index, row] of nodeRows.entries()) {
  const b = browserResult.rows[index];
  lines.push(`| ${row.cells} | ${row.native.p50.toFixed(3)} | ${row.equivalentJS.p50.toFixed(3)} | ${row.wasm.p50.toFixed(3)} | ${b.equivalentJS.p50.toFixed(3)} | ${b.wasm.p50.toFixed(3)} | ${(b.wasmMemoryBytes / 1048576).toFixed(2)} |`);
}
const summary = lines.join("\n") + "\n";
console.log(summary);
appendFileSync("rust-experiment-results/summary.md", summary);
