import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { assertDocument, assertWorkbook, assertFormat, expectedDocument } from "./semantic-goldens.mjs";
import { makeFormatter } from "./rust-wasm-host.mjs";
const host = await makeFormatter(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm"));
const cases = [
  ...["multi-json-bools-dates", "multi-json-inventory", "multi-mixed-csv-json-native", "multi-mixed-markdown-json", "format-matrix"].map((name) => [
    name,
    readFileSync("tests/e2e/fixtures/" + name + ".cel", "utf8")
  ]),
  [
    "typed-json",
    '@sheet Data [json]\n[{"10":1,"2":2,"s":"2026-01-01","number":1e21,"boolean":true,"empty":null,"quoted":"a\\\"b"},{"10":0,"2":-0,"s":"😀","number":1e-7,"boolean":false}]'
  ],
  ["empty-json", "@sheet Data [json]\n[]"],
  ["json-path-metadata", '@sheet Data [json:root:items]\n[{"id":1}]'],
  ["invalid-json-shape", '@sheet Data [json]\n{"a":1}\n@sheet Good\n| 2 |'],
  ["nested-json-shape", '@sheet Data [json]\n[{"a":{"b":1}}]\n@sheet Good\n| 2 |'],
  ["scalar-json-shape", "@sheet Data [json]\n[1]\n@sheet Good\n| 2 |"],
  ["csv-escaped", '@sheet Data [csv]\nname,notes\n"Ana, Luis","quote ""here"""\nA"bc"d,"  x  "']
];
for (const [name, source] of cases) {
  const native = spawnSync("packages/core-rust/target/release/cello-document", ["parse"], { input: source, encoding: "utf8" });
  assert.equal(native.status, 0, name + ": " + native.stderr);
  assertDocument(source, JSON.parse(native.stdout));
  assertDocument(source, host.parseDocument(source));
  for (const layout of ["compact", "pretty"]) {
    const result = spawnSync("packages/core-rust/target/release/cello-edit", ["format", layout], { input: source, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assertFormat(source, layout, result.stdout);
  }
}
// Syntax-error wording is parser-specific; Rust must preserve the same
// diagnostic classification, raw recovery cell and remaining workbook.
const broken = '@sheet Data [json]\n[{"a":\n@sheet Good\n| 2 |';
const actualBroken = host.parseDocument(broken);
assert.equal(actualBroken.workbook.diagnostics[0].code, "foreign-format-error");
assert.equal(actualBroken.workbook.diagnostics[0].severity, "error");
assert.equal(actualBroken.source, broken);
assert.deepEqual(
  actualBroken.workbook.sheets.map((s) => s.name),
  ["Data", "Good"]
);
assert.equal(actualBroken.workbook.sheets[1].rows[0].cells[0].value, 2);
assert.equal(actualBroken.sourceMap.sheets.length, 2);
const badNative = spawnSync("packages/core-rust/target/release/cello-document", ["parse"], { input: broken, encoding: "utf8" });
assert.equal(badNative.status, 0, badNative.stderr);
assert.deepEqual(JSON.parse(badNative.stdout), actualBroken);
const externalBroken = "@sheet Data [json]\n-> data.json\n@sheet Good\n| 2 |";
const badText = '[{"a":';
const badExpected = expectedDocument(externalBroken, "broken-external-json");
const badActual = host.parseDocument(externalBroken, [{ path: "data.json", resolvedPath: badExpected.dependencies[0].resolvedPath, text: badText }]);
assert.deepEqual(badActual.workbook.sheets, badExpected.workbook.sheets);
assert.deepEqual(badActual.dependencies, badExpected.dependencies);
assert.equal(badActual.workbook.diagnostics[0].external.path, "data.json");
assert.equal(badActual.workbook.diagnostics[0].line, 2);
assert.equal(badActual.workbook.diagnostics[0].severity, "error");

const dir = mkdtempSync(join(tmpdir(), "cello-json-"));
try {
  const data = '[{"id":"a","total":2},{"id":"b","total":null}]';
  const file = join(dir, "data.json");
  writeFileSync(file, data);
  const source = "@sheet Data [json]\n-> data.json\n@sheet Native\n| 1 |";
  const expected = expectedDocument(source, "external-json");
  const result = spawnSync("packages/core-rust/target/release/cello-external", ["data.json", expected.dependencies[0].resolvedPath, file], { input: source, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), JSON.parse(JSON.stringify(expected)));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
writeFileSync("native-results/json.json", JSON.stringify({ passed: cases.map(([name]) => name), external: 1 }, null, 2));
const summary =
  "\n## JSON and escaped delimited fields\n\nNative AST, source map, WASM and formatting parity: " + cases.length + " inline cases, plus one host-supplied JSON file.\n";
console.log(summary);
appendFileSync("native-results/summary.md", summary);
