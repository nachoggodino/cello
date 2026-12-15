import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { assertDocument } from "./semantic-goldens.mjs";
import { createNativeTestSession } from "./native-editor.mjs";
import { createNativeWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";

const wasm = readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm");
const scenarios = { ...PERFORMANCE_SCENARIOS, stress: { rows: 6250, columns: 16 } };
const fixtures = Object.entries(scenarios).map(([name, shape]) => ({ name, cells: shape.rows * shape.columns, source: createNativeWorkbook(shape) }));
function projection(doc, sheet, start, count) {
  return doc.workbook.sheets[sheet].rows.slice(start, start + count).map(({ index, sourceLine, kind, modifiers, cells }) => ({
    index,
    sourceLine,
    kind,
    modifiers,
    cells: cells.map(({ row, col, raw, kind, inferredType, value, modifiers, formula, formulaHeaders, colspan, rowspan }) => ({
      row,
      col,
      raw,
      kind,
      inferredType,
      value,
      modifiers,
      ...(formula === undefined ? {} : { formula, formulaHeaders }),
      colspan,
      rowspan
    }))
  }));
}
const host = await makeRetainedHost(wasm);
for (const fixture of fixtures) {
  const session = host.open(fixture.source);
  try {
    assert.equal(session.revision, 0);
    const expected = host.parseDocument(fixture.source);
    assertDocument(fixture.source, expected);
    assert.deepEqual(session.window(0, 0, 40), projection(expected, 0, 0, 40));
    assert.deepEqual(session.window(0, 5, 40), projection(expected, 0, 5, 40));
    assert.throws(() => session.window(0, 0, 1001));
    assert.equal(session.edit(1, 0, 1, 0, "101"), false);
    assert.equal(session.edit(0, 0, 1, 0, "^"), false);
    assert.equal(session.revision, 0);
    assert.equal(session.source(), fixture.source);
    const editor = createNativeTestSession({ source: fixture.source, sourceLayout: "compact" });
    let result;
    try {
      result = editor.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: "101", mode: "content" });
    } finally {
      editor.dispose();
    }
    assert.equal(result.ok, true, result.message);
    assert.equal(session.edit(0, 0, 1, 0, "101"), true);
    assert.equal(session.revision, 1);
    assert.throws(() => session.window(0, 0, 40, 0));
    assert.throws(() => session.visualMetadata(0));
    assert.equal(session.source(), result.source);
    assert.equal(session.window(0, 1, 1)[0].cells[0].value, 101);
    assert.deepEqual(session.window(0, 0, 40), projection(host.parseDocument(result.source), 0, 0, 40));
  } finally {
    session.close();
  }
  assert.throws(() => session.source());
}

const browser = await chromium.launch({ headless: true });
let result;
try {
  const page = await browser.newPage();
  const hostBundle = await build({
    entryPoints: ["packages/core/src/wasm/host.ts"],
    bundle: true,
    format: "iife",
    globalName: "CelloWasmHost",
    platform: "browser",
    write: false,
    minify: true
  });
  await page.addScriptTag({ content: hostBundle.outputFiles[0].text });
  result = await page.evaluate(
    async ({ wasm, fixtures, projectionCode }) => {
      const projection = new Function("return (" + projectionCode + ");")();
      const retained = await CelloWasmHost.createWasmHost(new Uint8Array(wasm));
      const full = await CelloWasmHost.createWasmHost(new Uint8Array(wasm));
      const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const measures = (op, samples = 15) => {
        for (let i = 0; i < 3; i++) op(i);
        const times = [];
        for (let i = 0; i < samples; i++) {
          const start = performance.now();
          op(i);
          times.push(performance.now() - start);
        }
        times.sort((a, b) => a - b);
        return { p50: times[Math.ceil(samples * 0.5) - 1], p95: times[Math.ceil(samples * 0.95) - 1] };
      };
      const rows = [];
      for (const { name, cells, source } of fixtures) {
        const expected = full.parseDocument(source);
        const session = retained.open(source);
        try {
          if (!equal(projection(expected, 0, 0, 40), session.window(0, 0, 40))) throw new Error("browser window parity failed");
        } finally {
          session.close();
        }
        const wasmFull = measures(() => full.parseDocument(source));
        const wasmOpen = measures(() => {
          const s = retained.open(source);
          s.close();
        });
        const opened = retained.open(source);
        try {
          const materializedWindow = measures(() => {
            for (let i = 0; i < 20; i++) projection(expected, 0, i, 40);
          });
          const wasmWindow = measures(() => {
            for (let i = 0; i < 20; i++) opened.window(0, i, 40);
          });
          const wasmEdit = measures((i) => {
            const value = i % 2 ? "101" : "102";
            if (!opened.edit(opened.revision, 0, 1, 0, value)) throw new Error("edit rejected");
            opened.window(0, 0, 40);
          });
          rows.push({
            name,
            cells,
            wasmFull,
            wasmOpen,
            materializedWindow20: materializedWindow,
            wasmWindow20: wasmWindow,
            wasmEdit,
            retainedMemoryBytes: retained.memoryBytes(),
            fullMemoryBytes: full.memoryBytes()
          });
        } finally {
          opened.close();
        }
      }
      const before = retained.memoryBytes();
      for (let i = 0; i < 20; i++) {
        const s = retained.open(fixtures.at(-1).source);
        s.close();
      }
      return { rows, initializationMs: retained.initializationMs, beforeBytes: before, afterBytes: retained.memoryBytes() };
    },
    { wasm: [...wasm], fixtures, projectionCode: projection.toString() }
  );
} finally {
  await browser.close();
}
writeFileSync("native-results/retained.json", JSON.stringify({ wasmBytes: wasm.length, wasmGzipBytes: gzipSync(wasm).length, browser: result }, null, 2));
const lines = [
  "",
  "## retained native document in Chromium",
  "",
  "Open/close includes parsing and host input copying; full JSON includes all serialization and reconstruction. Window measures 20 queries of up to 40 rows.",
  "",
  "| Cells | WASM full JSON ms | WASM retained open/close ms | Materialized JS 20 windows ms | WASM 20 windows ms | WASM edit + window ms | Retained pages MiB | Full JSON pages MiB |",
  "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
];
for (const row of result.rows)
  lines.push(
    `| ${row.cells} | ${row.wasmFull.p50.toFixed(3)} | ${row.wasmOpen.p50.toFixed(3)} | ${row.materializedWindow20.p50.toFixed(3)} | ${row.wasmWindow20.p50.toFixed(3)} | ${row.wasmEdit.p50.toFixed(3)} | ${(row.retainedMemoryBytes / 1048576).toFixed(1)} | ${(row.fullMemoryBytes / 1048576).toFixed(1)} |`
  );
lines.push(
  "",
  `WASM raw ${wasm.length} bytes, gzip ${gzipSync(wasm).length} bytes. Linear memory before/after 20 stress open/close cycles: ${result.beforeBytes}/${result.afterBytes} bytes (not browser RSS).`
);
const summary = lines.join("\n") + "\n";
console.log(summary);
appendFileSync("native-results/summary.md", summary);
