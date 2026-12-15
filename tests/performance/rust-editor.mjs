import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { performance } from "node:perf_hooks";
import { assertDocument, assertFormat } from "./semantic-goldens.mjs";
import { createCelloRuntime } from "../../dist/core/src/runtime.js";
const { formatSource } = await createCelloRuntime(readFileSync("dist/core/src/cello-core.wasm"));
import { createNativeTestSession } from "./native-editor.mjs";
import { createNativeWorkbook, createFormulaWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";
import { makeFormatter } from "./rust-wasm-host.mjs";

const binary = resolve("packages/core-rust/target/release/cello-edit");
const layout = "compact";
const op = (session, replacement) => {
  const result = session.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: replacement, mode: "content" });
  assert.equal(result.ok, true, result.message);
  return result.document.source;
};
function editOnce(source, sourceLayout, replacement) {
  const session = createNativeTestSession({ source, sourceLayout });
  try {
    return op(session, replacement);
  } finally {
    session.dispose();
  }
}
function run(executable, args, source) {
  const result = spawnSync(executable, args, { input: source, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}
if (process.argv[2] === "--sample") {
  const source = readFileSync(0, "utf8");
  const kind = process.argv[3];
  const session = kind === "edit" ? createNativeTestSession({ source, sourceLayout: layout }) : null;
  const operation = (i) => (session ? op(session, i % 2 ? "101" : "102") : formatSource(source, { layout }));
  for (let i = 0; i < 5; i++) operation(i + 1);
  const values = [];
  for (let i = 0; i < 30; i++) {
    const start = performance.now();
    operation(i);
    values.push(performance.now() - start);
  }
  values.sort((a, b) => a - b);
  session?.dispose();
  console.log(JSON.stringify({ p50: values[14], p95: values[28], p99: values[29] }));
} else {
  const previous = JSON.parse(readFileSync("native-results/document.json", "utf8"));
  const extra = {
    "unicode-crlf": "@sheet Report\r\n@header | Métrica | 😀 |\r\n| vacío | TRUE |\r\n",
    quoted: '@sheet Report\n| "TRUE" | FALSE | 1.2e3 | 2026-01-02 |',
    "formula-generated": createFormulaWorkbook(750),
    "omitted-cells": "@sheet Report\r\n@header | A | B | C |\r\n@defaults | 1 | 2 | 3 |\r\n| 😀 |\r\n| | |\r\n",
    whitespace: "  @sheet   Report  \r\n  @header | A | B |\r\n | x |    |  \r\n"
  };
  const corpus = previous.passed.map((name) => ({ name, source: extra[name] ?? readFileSync(join("tests/e2e/fixtures", name), "utf8") }));
  const wasmBytes = readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm");
  const host = await makeFormatter(wasmBytes);
  for (const { name, source } of corpus) {
    for (const mode of ["compact", "pretty"]) {
      const expected = formatSource(source, { layout: mode });
      assertFormat(source, mode, expected);
      assert.equal(run(binary, ["format", mode], source), expected, name);
      assert.equal(host.formatSource(source, mode), expected, name + " WASM");
      assert.equal(host.formatSource(expected, mode), expected, name + " idempotence");
    }
    assertDocument(source, host.parseDocument(source));
  }
  const edge = "@sheet Report\r\n@header | A | B |\r\n| 😀 | 2 |\r\n// preserve\r\n| x | 3 |\r\n";
  for (const mode of ["compact", "pretty"]) {
    assert.equal(run(binary, ["edit", mode, "101"], edge), editOnce(edge, mode, "101"));
  }
  const temporary = mkdtempSync(join(tmpdir(), "cello-editor-"));
  function measure(executable, args, source) {
    const path = join(temporary, "time.txt");
    const result = run("/usr/bin/time", ["-f", "%M %U %S", "-o", path, executable, ...args], source);
    const [rssKiB, user, system] = readFileSync(path, "utf8").trim().split(/\s+/).map(Number);
    return { ...JSON.parse(result), rssKiB, cpuSeconds: user + system };
  }
  const results = [];
  try {
    for (const [name, shape] of Object.entries({ ...PERFORMANCE_SCENARIOS, stress: { rows: 6250, columns: 16 } })) {
      const source = createNativeWorkbook(shape);
      assert.equal(run(binary, ["edit", layout, "101"], source), editOnce(source, layout, "101"));
      for (const kind of ["format", "edit"]) {
        results.push({
          name,
          kind,
          cells: shape.rows * shape.columns,
          editor: measure(process.execPath, [process.argv[1], "--sample", kind], source),
          rust: measure(binary, ["bench-" + kind, layout], source)
        });
      }
      const times = [];
      for (let i = 0; i < 5; i++) host.parseDocument(source);
      for (let i = 0; i < 10; i++) {
        const start = performance.now();
        const parsed = host.parseDocument(source);
        times.push(performance.now() - start);
        assert.equal(parsed.workbook.sheets.length, 1);
      }
      times.sort((a, b) => a - b);
      results.push({ name, kind: "wasm-json-document", cells: shape.rows * shape.columns, p50: times[4], wasmMemoryBytes: host.memoryBytes() });
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  writeFileSync("native-results/editor.json", JSON.stringify({ corpus: corpus.length, results }, null, 2));
  const lines = [
    "",
    "## native formatting and scalar editor, WASM document",
    "",
    `Exact formatting and WASM document parity: ${corpus.length} corpus documents.`,
    "",
    "| Cells | Operation | Host WASM p50 ms | Native CLI p50 ms | Host/CLI ratio | Host peak RSS MiB | CLI peak RSS MiB |",
    "| ---: | --- | ---: | ---: | ---: | ---: | ---: |"
  ];
  for (const { cells, kind, editor, rust } of results.filter((r) => r.editor))
    lines.push(
      `| ${cells} | ${kind} | ${editor.p50.toFixed(3)} | ${rust.p50.toFixed(3)} | ${(editor.p50 / rust.p50).toFixed(2)}x | ${(editor.rssKiB / 1024).toFixed(1)} | ${(rust.rssKiB / 1024).toFixed(1)} |`
    );
  lines.push("", "| Cells | WASM document JSON p50 ms | WASM pages MiB |", "| ---: | ---: | ---: |");
  for (const { cells, p50, wasmMemoryBytes } of results.filter((r) => !r.editor)) lines.push(`| ${cells} | ${p50.toFixed(3)} | ${(wasmMemoryBytes / 1048576).toFixed(1)} |`);
  const summary = lines.join("\n") + "\n";
  console.log(summary);
  appendFileSync("native-results/summary.md", summary);
}
