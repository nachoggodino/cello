import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync, appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { performance } from "node:perf_hooks";
import { parse } from "../../dist/core/src/index.js";
import { createNativeWorkbook, createFormulaWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";

const binary = resolve("packages/core-rust/target/release/cello-parse");
const maxBuffer = 128 * 1024 * 1024;
// All self-contained fixtures must pass. These two are covered by the
// host-authority tests in rust-foreign.mjs, which supply their external files.
const externalOnly = new Set(["external-source.cel", "multi-external-firstsheet.cel"]);
function run(executable, args, source) {
  return spawnSync(executable, args, { input: source, encoding: "utf8", maxBuffer });
}

if (process.argv[2] === "--sample") {
  const source = readFileSync(0, "utf8");
  for (let i = 0; i < 5; i++) parse(source);
  const values = [];
  let checksum = 0;
  for (let i = 0; i < 30; i++) {
    const start = performance.now();
    const book = parse(source);
    values.push(performance.now() - start);
    checksum ^= book.sheets.length;
  }
  values.sort((a, b) => a - b);
  console.log(JSON.stringify({ p50: values[14], p95: values[28], p99: values[29], checksum }));
} else {
  const fixtures = readdirSync("tests/e2e/fixtures").filter((name) => name.endsWith(".cel")).map((name) => ({ name, source: readFileSync(join("tests/e2e/fixtures", name), "utf8") }));
  const cases = [
    { name: "unicode-crlf", source: "@sheet Report\r\n@header | Métrica | 😀 |\r\n| vacío | TRUE |\r\n" },
    { name: "quoted", source: '@sheet Report\n| "TRUE" | FALSE | 1.2e3 | 2026-01-02 |' },
    { name: "formula-generated", source: createFormulaWorkbook(750) }
  ];
  const passed = [];
  const unsupported = [];
  for (const { name, source } of [...fixtures, ...cases]) {
    const result = run(binary, ["parse"], source);
    if (result.status === 2) {
      assert(externalOnly.has(name), `Unexpected unsupported fixture ${name}: ${result.stderr}`);
      unsupported.push({ name, reason: result.stderr.trim() });
      continue;
    }
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), JSON.parse(JSON.stringify(parse(source))), name);
    passed.push(name);
  }
  assert.deepEqual(new Set(unsupported.map(item => item.name)), externalOnly, "host-only fixture list changed; update the external parity tests explicitly");
  const temporary = mkdtempSync(join(tmpdir(), "cello-semantic-"));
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
      const result = run(binary, ["parse"], source);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), JSON.parse(JSON.stringify(parse(source))), name);
      results.push({ name, cells: shape.rows * shape.columns, ts: measure(process.execPath, [process.argv[1], "--sample"], source), rust: measure(binary, ["bench"], source) });
    }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
  writeFileSync("rust-experiment-results/semantic.json", JSON.stringify({ passed, unsupported, results }, null, 2));
  const lines = [
    "", "## Phase 3: native semantic AST parity and parsing", "",
    `Exact AST JSON parity: ${passed.length}/${fixtures.length + cases.length} documents; ${unsupported.length} explicitly unsupported.`,
    `Passed: ${passed.join(", ")}`, "",
    "| Cells | TS p50 ms | Rust p50 ms | Speedup | TS peak RSS MiB | Rust peak RSS MiB | TS CPU s | Rust CPU s |",
    "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
  ];
  for (const { cells, ts, rust } of results) lines.push(`| ${cells} | ${ts.p50.toFixed(3)} | ${rust.p50.toFixed(3)} | ${(ts.p50 / rust.p50).toFixed(2)}x | ${(ts.rssKiB / 1024).toFixed(1)} | ${(rust.rssKiB / 1024).toFixed(1)} | ${ts.cpuSeconds.toFixed(3)} | ${rust.cpuSeconds.toFixed(3)} |`);
  const summary = lines.join("\n") + "\n";
  console.log(summary);
  appendFileSync("rust-experiment-results/summary.md", summary);
}
