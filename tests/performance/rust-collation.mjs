import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const bytes = readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm");
const bundle = await build({
  stdin: {
    contents:
      'export { createNativeViewEngine } from "./packages/core/src/renderer/native-view.ts"; export { viewCell } from "./packages/core/src/shared/table-view-engine.ts"; export { TABLE_VIEW_ENGINE_WASM } from "./packages/core/src/renderer/table-view-engine.generated.js";',
    resolveDir: process.cwd()
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false
});
const { createNativeViewEngine, viewCell, TABLE_VIEW_ENGINE_WASM } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const standalone = await createNativeViewEngine(TABLE_VIEW_ENGINE_WASM);
const projectTableView = standalone.project;
const rows = (source) =>
  host
    .parseDocument(source)
    .workbook.sheets[0].rows.map((r, rowIndex) => ({
      rowIndex,
      header: r.kind === "header",
      cells: r.cells.map((c) => viewCell(c.value, typeof c.value === "string" ? c.value : ""))
    }));
const source =
  "@sheet S\n@header | City | Count |\n@view Alphabetic | @sort asc | |\n| Item 10 | 4 |\n| Item 2 | 5 |\n| Ávila | 6 |\n| avila | 7 |\n| Åland | 8 |\n| 2 | 9 |\n| TRUE | 10 |\n| | 11 |\n| 😀 | 12 |\n| prototype | 13 |\n@header | City | Count |\n| Zoo | 14 |\n| a | 15 |";
const host = await makeRetainedHost(bytes);
const session = host.open(source);
try {
  for (const rules of [[{ sort: "asc" }], [{ sort: "desc" }], [{ sort: "asc" }, { filter: ">=5" }], [{ filter: "*item*", sort: "desc" }]]) {
    assert.deepEqual(session.projectCollated(0, rules), projectTableView(rows(source), rules));
  }
  assert.deepEqual(session.projectSavedCollated(0, 0), projectTableView(rows(source), [{ sort: "asc" }]));
  assert.deepEqual(session.projectCollated(0, [{ filter: "*item*", sort: "desc" }]), { visibleRowIndices: [0, 1, 2, 11], hiddenRowCount: 10 });
  assert.equal(session.edit(0, 0, 1, 0, "Zebra"), true);
  assert.deepEqual(session.projectCollated(0, [{ sort: "asc" }]), projectTableView(rows(session.source()), [{ sort: "asc" }]));
  assert.equal(session.undo(1), true);
  assert.deepEqual(session.projectCollated(0, [{ sort: "desc" }]), projectTableView(rows(source), [{ sort: "desc" }]));
} finally {
  session.close();
}
const browserBundle = await build({
  stdin: {
    contents:
      'export { createNativeViewEngine } from "./packages/core/src/renderer/native-view.ts"; export { viewCell } from "./packages/core/src/shared/table-view-engine.ts"; export { TABLE_VIEW_ENGINE_WASM } from "./packages/core/src/renderer/table-view-engine.generated.js";',
    resolveDir: process.cwd()
  },
  bundle: true,
  format: "iife",
  globalName: "CelloProjection",
  platform: "browser",
  write: false,
  minify: true
});
const browser = await chromium.launch({ headless: true });
let results;
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: browserBundle.outputFiles[0].text });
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
  results = await page.evaluate(
    async ({ bytes }) => {
      const host = await CelloWasmHost.createWasmHost(new Uint8Array(bytes));
      const standalone = await CelloProjection.createNativeViewEngine(CelloProjection.TABLE_VIEW_ENGINE_WASM);
      const measure = (fn) => {
        for (let i = 0; i < 3; i++) fn();
        const t = [];
        for (let i = 0; i < 20; i++) {
          const start = performance.now();
          fn();
          t.push(performance.now() - start);
        }
        t.sort((a, b) => a - b);
        return t[9];
      };
      return [250, 1500, 6250].flatMap((count) =>
        [20, count].map((unique) => {
          const source = ["@sheet S", "@header | Name | Amount |", ...Array.from({ length: count }, (_, i) => "| Item " + ((i * 97) % unique) + " | " + i + " |")].join("\n");
          const doc = host.parseDocument(source);
          const rows = doc.workbook.sheets[0].rows.map((r, rowIndex) => ({
            rowIndex,
            header: r.kind === "header",
            cells: r.cells.map((c) => CelloProjection.viewCell(c.value, typeof c.value === "string" ? c.value : ""))
          }));
          const rules = [{ sort: "asc" }];
          const session = host.open(source);
          try {
            const expected = standalone.project(rows, rules);
            const start = performance.now();
            const actual = session.projectCollated(0, rules);
            const cold = performance.now() - start;
            if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error("collation mismatch");
            return { rows: count, unique, cold, standalone: measure(() => standalone.project(rows, rules)), wasm: measure(() => session.projectCollated(0, rules)) };
          } finally {
            session.close();
          }
        })
      );
    },
    { bytes: [...bytes] }
  );
} finally {
  await browser.close();
}
writeFileSync("native-results/collation.json", JSON.stringify(results, null, 2));
const lines = [
  "",
  "## exact host-assisted text collation",
  "",
  "| Rows | Distinct keys | Standalone WASM p50 ms | WASM cold ms | WASM cached p50 ms |",
  "| ---: | ---: | ---: | ---: | ---: |"
];
for (const r of results) lines.push(`| ${r.rows} | ${r.unique} | ${r.standalone.toFixed(3)} | ${r.cold.toFixed(3)} | ${r.wasm.toFixed(3)} |`);
const summary = lines.join("\n") + "\n";
console.log(summary);
appendFileSync("native-results/summary.md", summary);
