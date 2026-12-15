import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { performance } from "node:perf_hooks";
import { assertDocument, assertWorkbook, assertFormat, expectedDocument } from "./semantic-goldens.mjs";
import { createNativeWorkbook, createFormulaWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";

const binary = resolve("packages/core-rust/target/release/cello-document");
function run(executable, args, source) {
  return spawnSync(executable, args, { input: source, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
}
{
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
    assertDocument(source,JSON.parse(result.stdout));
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
      results.push({ name, cells: shape.rows * shape.columns, rust: measure(binary, ["bench"], source) });
    }
  } finally { rmSync(temporary, { recursive: true, force: true }); }
  writeFileSync("rust-experiment-results/document.json", JSON.stringify({ passed: corpus.map((x) => x.name), results }, null, 2));
  const lines = [
    "", "## Phase 4: native document including source maps", "",
    `Historical ParsedCelloDocument golden checks: ${corpus.length} corpus documents and four generated scale fixtures.`,
    "", "| Cells | Native p50 ms | Native peak RSS MiB | Native CPU s |",
    "| ---: | ---: | ---: | ---: |"
  ];
  for (const { cells, rust } of results) lines.push(`| ${cells} | ${rust.p50.toFixed(3)} | ${(rust.rssKiB / 1024).toFixed(1)} | ${rust.cpuSeconds.toFixed(3)} |`);
  const summary = lines.join("\n") + "\n";
  console.log(summary);
  appendFileSync("rust-experiment-results/summary.md", summary);
}
