import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync, appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { performance } from "node:perf_hooks";
import { assertDocument, assertWorkbook, assertFormat, expectedDocument } from "./semantic-goldens.mjs";
import { createNativeWorkbook, createFormulaWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";

import { createCelloRuntime } from "../../dist/core/src/runtime.js";
const runtime = await createCelloRuntime(readFileSync("dist/core/src/cello-core.wasm"));
const binary = resolve("packages/core-rust/target/release/cello-parse");
const maxBuffer = 128 * 1024 * 1024;
// All self-contained fixtures must pass. These two are covered by the
// host-authority tests in rust-foreign.mjs, which supply their external files.
const externalOnly = new Set(["external-source.cel", "multi-external-firstsheet.cel"]);
function run(executable, args, source) {
  return spawnSync(executable, args, { input: source, encoding: "utf8", maxBuffer });
}

{
  const fixtures = readdirSync("tests/e2e/fixtures")
    .filter((name) => name.endsWith(".cel"))
    .map((name) => ({ name, source: readFileSync(join("tests/e2e/fixtures", name), "utf8") }));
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
    assertWorkbook(source, JSON.parse(result.stdout));
    assertWorkbook(source, runtime.parse(source));
    assertDocument(source, runtime.parseDocument(source));
    passed.push(name);
  }
  assert.deepEqual(new Set(unsupported.map((item) => item.name)), externalOnly, "host-only fixture list changed; update the external parity tests explicitly");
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
      assertWorkbook(source, JSON.parse(result.stdout));
      assertWorkbook(source, runtime.parse(source));
      assertDocument(source, runtime.parseDocument(source));
      results.push({ name, cells: shape.rows * shape.columns, rust: measure(binary, ["bench"], source) });
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  writeFileSync("native-results/semantic.json", JSON.stringify({ passed, unsupported, results }, null, 2));
  const lines = [
    "",
    "## native semantic AST parity and parsing",
    "",
    `Historical AST golden checks: ${passed.length}/${fixtures.length + cases.length} documents; ${unsupported.length} explicitly unsupported.`,
    `Passed: ${passed.join(", ")}`,
    "",
    "| Cells | Native p50 ms | Native peak RSS MiB | Native CPU s |",
    "| ---: | ---: | ---: | ---: |"
  ];
  for (const { cells, rust } of results) lines.push(`| ${cells} | ${rust.p50.toFixed(3)} | ${(rust.rssKiB / 1024).toFixed(1)} | ${rust.cpuSeconds.toFixed(3)} |`);
  const summary = lines.join("\n") + "\n";
  console.log(summary);
  appendFileSync("native-results/summary.md", summary);
}
