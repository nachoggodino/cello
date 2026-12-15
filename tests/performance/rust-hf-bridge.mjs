import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { createCelloRuntime } from "../../dist/core/src/runtime.js";
const { evaluate } = await createCelloRuntime(readFileSync("dist/core/src/cello-core.wasm"));
import { createFormulaWorkbook, createNativeWorkbook } from "./fixtures.mjs";
// The published package deliberately omits private entrypoints. Build the
// internal adapter exactly as the other bridge tests do, with a resolvable
// external HyperFormula import even from the resulting data URL.
const evaluatorBundle = await build({
  stdin: {
    contents:
      'export { evaluateNativeSemanticWorkbook as evaluateSemanticWorkbook, computedCellValues } from "./packages/editor-core/src/semantic-evaluation.ts"; export { bindCalculation, createCalculationOwner, closeCalculationOwner } from "./packages/core/src/evaluator/calculation-owner.ts";',
    resolveDir: process.cwd()
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [
    {
      name: "resolve-hyperformula",
      setup(builder) {
        builder.onResolve({ filter: /^hyperformula$/ }, () => ({ path: import.meta.resolve("hyperformula"), external: true }));
      }
    }
  ]
});
const { evaluateSemanticWorkbook, bindCalculation, createCalculationOwner, closeCalculationOwner, computedCellValues } = await import(
  "data:text/javascript;base64," + Buffer.from(evaluatorBundle.outputFiles[0].text).toString("base64")
);
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host = await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm"));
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
const flatten = (b) =>
  b.sheets.flatMap((s, sheet) => s.rows.flatMap((r, row) => r.cells.flatMap((c, col) => (c.kind === "formula" ? [{ sheet, row, col, value: c.computed }] : []))));
const rows = (b) =>
  b.sheets[0].rows.map((r, rowIndex) => ({
    rowIndex,
    header: r.kind === "header",
    cells: r.cells.map((c) => {
      const v = c.kind === "formula" ? c.computed : c.value;
      return viewCell(v, typeof v === "string" ? v : "");
    })
  }));
for (const source of [createFormulaWorkbook(250), "@sheet S\n| 2 | =1/3 | =TRUE() | =1/0 |\n| 3 | =AVERAGE(A1:A2) | =FALSE() | =1+1 |"]) {
  const rs = host.open(source);
  const rules = [{}, { filter: ">=0", sort: "desc" }];
  try {
    const b = await evaluate(source),
      values = flatten(b);
    assert.throws(() => rs.projectEvaluated(0, rules));
    assert.equal(rs.setComputed(1, values), false);
    assert.equal(rs.setComputed(0, values.slice(1)), false);
    assert.equal(rs.setComputed(0, [...values, values[0]]), false);
    assert.equal(rs.setComputed(0, values), true);
    assert.deepEqual(rs.projectEvaluated(0, rules), projectTableView(rows(b), rules));
    assert.equal(rs.setComputed(0, []), false);
    assert.deepEqual(rs.projectEvaluated(0, rules), projectTableView(rows(b), rules));
    const row = source.includes("@header") ? 1 : 0;
    assert.equal(rs.edit(0, 0, row, 0, "9"), true);
    assert.throws(() => rs.projectEvaluated(0, rules));
    assert.equal(rs.setComputed(0, values), false);
    const updated = await evaluate(rs.source());
    assert.equal(rs.setComputed(1, flatten(updated)), true);
    assert.deepEqual(rs.projectEvaluated(0, rules), projectTableView(rows(updated), rules));
    assert.equal(rs.undo(1), true);
    assert.throws(() => rs.projectEvaluated(0, rules));
  } finally {
    rs.close();
  }
}
console.log("HyperFormula host snapshots: parity, stale revisions, complete addresses, invalidation and error values passed.");

const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
const transfer = [];
// The calculation projection uses the same evaluator, including global row
// addresses, and skips every semantic cell when there are no formulas.
for (const [name, source] of [
  ["formula rows", createFormulaWorkbook(250)],
  ["defaults and headers", "@sheet S\n@header | A | B |\n@defaults | 7 | =A |\n| | |\n@header | X | Y |\n| 2 | =X*2 |"],
  ["cross-sheet", "@sheet First\n@header | A | B |\n| 7 | =A*2 |\n@sheet Second\n| =SUM(First!B[*]) |"],
  ["foreign literal input", "@sheet Foreign [csv]\na,b\n1,2\n@sheet S\n| =Foreign!B2 |"],
  ["formula errors", "@sheet S\n| 2 | =1/3 | =TRUE() | =1/0 |\n| 3 | =AVERAGE(A1:A2) | =FALSE() | =1+1 |"],
  [
    "reference grammar",
    [
      "@sheet Data",
      "@header | Amount | Rate |",
      "| 5 | 7 |",
      "| 9 | 11 |",
      "@sheet Empty",
      "@header | Amount |",
      "@sheet Report",
      "@header | Amount | Rate |",
      ...[
        "=AVG (Amount)",
        "=SUM(Amount)",
        "=SUM(!!Amount[*])",
        "=Data!Amount[03]",
        "=SUM(Data!Amount[2:3])",
        "=Amount[1]+Rate",
        "=IF(TRUE,Amount,Rate)",
        "=SUM(Empty!Amount)",
        "=SUM(Unknown)",
        "=Ghost!Amount",
        '=IF(Amount>0,"Amount","Rate")',
        "=Data!A1+$A$1",
        "=SUM(Amount[*])",
        "=SUM(1,SUM(Amount))",
        "=SUM(Amount, Rate)",
        "=1+foo.Amount",
        "=AVERAGE(Amount [*])"
      ].map((formula) => "| 1 | " + formula + " |"),
      "@header | Rate | Amount |",
      "| 5 | =Rate*2 |"
    ].join("\n")
  ]
]) {
  const evaluated = await evaluate(source);
  const reference = {
    values: computedCellValues(evaluated),
    diagnostics: evaluated.diagnostics.filter((d) => d.stage === "evaluate"),
    ambiguous: evaluated.diagnostics.some((d) => d.code === "ambiguous-workbook-identity")
  };
  const full = host.open(source),
    incremental = host.open(source, true);
  try {
    const compact = full.calculation();
    assert.deepEqual(incremental.calculation(), compact);
    const fullBytes = bytes(full.workbook()),
      calculationBytes = bytes(compact);
    assert.deepEqual(await evaluateSemanticWorkbook(compact), reference);
    assert(calculationBytes < fullBytes);
    transfer.push({ name, fullBytes, calculationBytes });
    assert.equal("aliases" in full.calculation(), false);
    for (const sheet of full.calculation().sheets)
      for (const row of sheet.rows)
        for (const cell of row.cells) {
          assert.equal("raw" in cell, false);
          assert.equal("modifiers" in cell, false);
          assert.equal("colspan" in cell, false);
        }
    assert.throws(() => full.calculation(1));
  } finally {
    full.close();
    incremental.close();
  }
}
{
  const literal = host.open(createNativeWorkbook({ rows: 6250, columns: 16 }), true);
  try {
    const input = literal.calculation();
    assert.deepEqual(input, { ambiguous: false, sheets: [], diagnostics: [] });
    transfer.push({ name: "100,000 literal data cells", fullBytes: bytes(literal.workbook()), calculationBytes: bytes(input) });
    assert.equal(literal.editToken(0, 0, 1, 0, "=1+1"), true);
    assert.throws(() => literal.calculation(0));
    assert.deepEqual((await evaluateSemanticWorkbook(literal.calculation())).values, { "0:1:0": 2 });
    assert.equal(literal.undo(1), true);
    assert.deepEqual(literal.calculation(), input);
  } finally {
    literal.close();
  }
}
{
  const ambiguous = host.open("@sheet X\n|1|\n@sheet X\n|2|", true);
  try {
    const input = ambiguous.calculation();
    assert.deepEqual(input, { ambiguous: true, sheets: [], diagnostics: [] });
    const result = await evaluateSemanticWorkbook(input);
    assert.equal(result.ambiguous, true);
    assert.deepEqual(result.values, {});
    assert.equal(result.diagnostics[0].code, "ambiguous-workbook-identity");
  } finally {
    ambiguous.close();
  }
}
console.log("Compact calculation projection: formula, literal, foreign, identity, revision and partition parity passed.");
console.log("Calculation transfer bytes: " + JSON.stringify(transfer));

{
  const owner = createCalculationOwner(),
    rs = host.open(createFormulaWorkbook(250), true);
  const freshTimes = [],
    retainedTimes = [];
  const measure = async (input, retained) => {
    const start = performance.now();
    const result = await evaluateSemanticWorkbook(retained ? bindCalculation(input, owner, rs.revision) : input);
    (retained ? retainedTimes : freshTimes).push(performance.now() - start);
    return result;
  };
  try {
    assert.deepEqual(await measure(rs.calculation(), true), await measure(rs.calculation(), false));
    for (let i = 0; i < 20; i++) {
      assert.equal(rs.edit(rs.revision, 0, 1, 0, String(1000 + i)), true);
      assert.deepEqual(await measure(rs.calculation(), true), await measure(rs.calculation(), false));
    }
    assert.equal(owner.builds, 1);
    assert.equal(owner.updates, 20);
    assert.equal(owner.updatedCells, 20);
    // Stale inputs cannot overwrite the current graph.
    const stale = bindCalculation(rs.calculation(), owner, rs.revision);
    assert.equal(rs.edit(rs.revision, 0, 1, 0, "777"), true);
    const current = bindCalculation(rs.calculation(), owner, rs.revision);
    assert.deepEqual(await evaluateSemanticWorkbook(current), await evaluateSemanticWorkbook(rs.calculation()));
    await evaluateSemanticWorkbook(stale);
    assert.equal(owner.updates, 21);
    // Structural and literal transitions rebuild/release, not silently reuse.
    assert.equal(rs.replace(rs.revision, "@sheet Other\n|=1/0|"), true);
    assert.deepEqual(await measure(rs.calculation(), true), await measure(rs.calculation(), false));
    assert.equal(owner.builds, 2);
    assert.equal(rs.replace(rs.revision, "@sheet Other\n|1|"), true);
    assert.deepEqual(await measure(rs.calculation(), true), await measure(rs.calculation(), false));
    assert.equal(owner.release, undefined);
    const median = (times) => [...times.slice(1, 21)].sort((a, b) => a - b)[10];
    console.log(
      "Retained HyperFormula graph: " +
        JSON.stringify({
          builds: owner.builds,
          updates: owner.updates,
          updatedCells: owner.updatedCells,
          freshMedianMs: median(freshTimes),
          incrementalMedianMs: median(retainedTimes)
        })
    );
  } finally {
    closeCalculationOwner(owner);
    rs.close();
  }
}

{
  const owner = createCalculationOwner();
  // Compact 300-row input exercises the row-block boundary, and Unicode,
  // numeric and text typing must come from the canonical parser.
  const source = createFormulaWorkbook(300)
    .replaceAll(" | ", "|")
    .replaceAll("| ", "|")
    .replaceAll(" |", "|")
    .replace(/^@header\|/m, "@header |");
  const rs = host.open(source, true);
  assert.equal(rs.parsedBlocks, 3, "fixture must exercise actual row-block storage");
  let transferred = 0;
  try {
    assert.equal(rs.calculationDelta(0), undefined);
    assert.deepEqual(await evaluateSemanticWorkbook(bindCalculation(rs.calculation(), owner, 0)), await evaluateSemanticWorkbook(rs.calculation()));
    const fullBytes = bytes(rs.calculation());
    for (const [row, col, value] of [
      [1, 0, "42"],
      [129, 1, "TRUE"],
      [257, 0, '"007"'],
      [130, 1, "😀"],
      [1, 0, ""]
    ]) {
      const base = rs.revision;
      assert.equal(rs.edit(base, 0, row, col, value), true);
      const delta = rs.calculationDelta(base);
      assert.equal(delta.base, base);
      assert.equal(delta.revision, rs.revision);
      assert.equal(delta.cells.length, 1);
      const full = rs.calculation();
      assert.deepEqual(delta.cells[0].cell, full.sheets[0].rows[row].cells[col]);
      transferred += bytes(delta);
      assert.throws(() => rs.calculationDelta(base, base));
      assert.equal(rs.calculationDelta(base + 1), undefined);
      const input = bindCalculation({ ambiguous: false, sheets: [], diagnostics: [], delta }, owner, rs.revision, () => {
        throw Error("unexpected full projection");
      });
      assert.deepEqual(await evaluateSemanticWorkbook(input), await evaluateSemanticWorkbook(full));
    }
    assert.equal(owner.builds, 1);
    assert.equal(owner.updates, 5);
    assert.equal(rs.editToken(rs.revision, 0, 1, 1, "=1+1"), true);
    assert.equal(rs.calculationDelta(rs.revision - 1), undefined);
    assert.equal(rs.undo(rs.revision), true);
    assert.equal(rs.calculationDelta(rs.revision - 1), undefined);
    console.log("Verified scalar calculation delta transfer: " + JSON.stringify({ fullBytes, meanDeltaBytes: transferred / 5, updates: owner.updates }));
  } finally {
    closeCalculationOwner(owner);
    rs.close();
  }
}
