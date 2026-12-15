import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createNativeWorkbook, createFormulaWorkbook } from "./fixtures.mjs";

const args = process.argv.slice(2);
if (args[0] === "--worker") {
  const mode = args[1],
    rows = Number(args[2]);
  const source = createNativeWorkbook({ rows, columns: 16 });
  assert.equal(mode, "rust");
  const bytes = readFileSync("dist/core/src/cello-core.wasm");
  const runtime = await (await import("../../dist/core/src/runtime.js")).createCelloRuntime(bytes);
  const { session, dispose } = (await (await import("../../dist/editor-core/src/public.js")).createEditorRuntime(bytes)).createEditorSession({ source });
  const metrics = {};
  const formulaRows = Math.min(rows, 2500);
  const formulaSource = createFormulaWorkbook(formulaRows);
  const checksum = createHash("sha256");
  async function measure(name, op, count = 5) {
    await op();
    const samples = [];
    const cpu = process.cpuUsage();
    for (let i = 0; i < count; i++) {
      const start = performance.now();
      const value = await op();
      samples.push(performance.now() - start);
      checksum.update(String(value));
    }
    const usage = process.cpuUsage(cpu);
    samples.sort((a, b) => a - b);
    metrics[name] = { medianMs: samples[Math.floor(samples.length / 2)], cpuMs: (usage.user + usage.system) / 1000 / count };
  }
  try {
    await measure("document", () => runtime.parseDocument(source).workbook.sheets[0].rows.length);
    let flip = false;
    await measure("typing", () => {
      flip = !flip;
      const result = session.setSource(source + "\n// " + (flip ? "a" : "b"), { history: "merge", historyGroup: "typing" });
      assert.equal(result.ok, true);
      return result.snapshot.source;
    });
    await measure("edit", () => {
      flip = !flip;
      const result = session.execute({ type: "update-cell", address: { sheetIndex: 0, rowIndex: 1, colIndex: 0 }, source: flip ? "999" : "998", mode: "content" });
      assert.equal(result.ok, true, result.message);
      return result.source;
    });
    await measure("format", () => {
      flip = !flip;
      const result = session.format(flip ? "pretty" : "compact");
      assert.equal(result.ok, true, result.message);
      return result.source;
    });
    await measure("render", () => runtime.render(source, { nonce: "benchmark", interactive: false, evaluate: false }), 3);
    // Keep the historical 250-row workload comparable and measure a separate
    // representative formula-heavy document end to end.
    await measure("formulas", () => runtime.render(createFormulaWorkbook(Math.min(rows, 250)), { nonce: "benchmark", interactive: false }), 3);
    const expectedTotal = Array.from({ length: formulaRows }, (_, i) => (((i + 1) % 9) + 1) * ((((i + 1) % 17) + 1) / 2)).reduce((a, b) => a + b, 0);
    await measure(
      "formula-evaluate-stress",
      async () => {
        const workbook = await runtime.evaluate(formulaSource);
        assert.equal(workbook.diagnostics.length, 0);
        const data = workbook.sheets[0].rows;
        assert.equal(data.length, formulaRows + 1);
        assert.equal(
          data.reduce((n, row) => n + row.cells.filter((c) => c.kind === "formula").length, 0),
          formulaRows * 2
        );
        assert.equal(
          data.slice(1).reduce((n, row) => n + row.cells[2].computed, 0),
          expectedTotal
        );
        return expectedTotal;
      },
      3
    );
    await measure("formula-render-stress", () => runtime.render(formulaSource, { nonce: "benchmark", interactive: false }), 3);
    console.log(
      JSON.stringify({ mode, rows, formulaRows, formulaCells: formulaRows * 2, metrics, peakRssMiB: process.resourceUsage().maxRSS / 1024, checksum: checksum.digest("hex") })
    );
  } finally {
    dispose();
  }
} else {
  const results = [];
  for (const rows of [250, 1500, 6250]) {
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--worker", "rust", String(rows)], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 });
    assert.equal(r.status, 0, r.stderr);
    results.push({ cells: rows * 16, rust: JSON.parse(r.stdout) });
  }
  writeFileSync("native-results/runtime-cutover.json", JSON.stringify(results, null, 2));
  const lines = ["", "## Published native runtime and editor session", "", "| Cells | Operation | Median ms | CPU ms |", "| ---: | --- | ---: | ---: |"];
  for (const r of results)
    for (const [name, metric] of Object.entries(r.rust.metrics)) {
      lines.push("| " + [r.cells, name, metric.medianMs.toFixed(3), metric.cpuMs.toFixed(3)].join(" | ") + " |");
    }
  lines.push("", "Formula stress fixtures: " + results.map((r) => r.rust.formulaRows + " rows / " + r.rust.formulaCells + " formulas").join("; ") + ".");
  lines.push("", "Whole-process peak RSS (includes initialization, JS, WASM and HyperFormula):", "", "| Cells | MiB |", "| ---: | ---: |");
  for (const r of results) lines.push("| " + [r.cells, r.rust.peakRssMiB.toFixed(1)].join(" | ") + " |");
  const summary = lines.join("\n") + "\n";
  console.log(summary);
  appendFileSync("native-results/summary.md", summary);
}
