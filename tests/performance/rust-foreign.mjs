import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { assertDocument, assertWorkbook, assertFormat, expectedDocument } from "./semantic-goldens.mjs";
import { makeFormatter } from "./rust-wasm-host.mjs";
const host = await makeFormatter(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm"));
const cases = [
  ...[
    "multi-csv-noheader-coords",
    "multi-csv-regional-rollup",
    "multi-excel-budget-rollup",
    "multi-markdown-scoreboard",
    "multi-semicolon-custom-delim",
    "multi-tsv-ops-rollup"
  ].map((name) => [name, readFileSync("tests/e2e/fixtures/" + name + ".cel", "utf8")]),
  ["quoted-csv", '@sheet Data [csv]\r\nname,amount\r\n"Ana, Luis",12\r\n"TRUE", 1\r\n'],
  ["unclosed-quote", '@sheet Data [csv]\r\nname,amount\r\n"Ana, Luis,12\r\nMadrid,5\r\n@sheet Report\r\n| =1+1 |']
];
for (const [name, source] of cases) {
  const native = spawnSync("packages/core-rust/target/release/cello-document", ["parse"], { input: source, encoding: "utf8" });
  assert.equal(native.status, 0, name + native.stderr);
  assertDocument(source, JSON.parse(native.stdout));
  assertDocument(source, host.parseDocument(source));
  for (const layout of ["compact", "pretty"]) {
    const result = spawnSync("packages/core-rust/target/release/cello-edit", ["format", layout], { input: source, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assertFormat(source, layout, result.stdout);
  }
}
const external = ["external-source", "multi-external-firstsheet"];
for (const name of external) {
  const source = readFileSync("tests/e2e/fixtures/" + name + ".cel", "utf8");
  const path = source.match(/^-> (.+)$/m)[1].trim();
  const expected = expectedDocument(source, name);
  assert.equal(expected.workbook.diagnostics.length, 0);
  const dependency = expected.dependencies[0];
  const result = spawnSync("packages/core-rust/target/release/cello-external", [path, dependency.resolvedPath, path], { input: source, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), JSON.parse(JSON.stringify(expected)), name);
  const inputs = [{ path, resolvedPath: dependency.resolvedPath, text: readFileSync(path, "utf8").replace(/\r\n?/g, "\n") }];
  assert.deepEqual(host.parseDocument(source, inputs), JSON.parse(JSON.stringify(expected)), name + " WASM explicit input");
  assert.throws(() => host.parseDocument(source, [...inputs, ...inputs]), "duplicate host inputs must fail closed");
  assert.throws(() => host.parseDocument(source, [{ ...inputs[0], path: "other.csv" }]), "unrelated input cannot grant file access");
  const absent = spawnSync("packages/core-rust/target/release/cello-document", ["parse"], { input: source, encoding: "utf8" });
  assert.equal(absent.status, 2, "must require host input");
}
writeFileSync("native-results/foreign.json", JSON.stringify({ inline: cases.map(([name]) => name), external }, null, 2));
const summary =
  "\n## foreign sheets\n\nExact inline native document, WASM and formatting parity: " + cases.length + " cases; host-supplied external parity: " + external.length + " cases.\n";
console.log(summary);
appendFileSync("native-results/summary.md", summary);

const badExternalSource = "@sheet Data [csv]\n-> data.csv\n@sheet Report\n| =1+1 |";
const badExternalText = 'name,amount\n"Ana, Luis,12\nMadrid,5\n';
const badExpected = expectedDocument(badExternalSource, "bad-external");
const badDependency = badExpected.dependencies[0];
assert.deepEqual(host.parseDocument(badExternalSource, [{ path: "data.csv", resolvedPath: badDependency.resolvedPath, text: badExternalText }]), badExpected);
assert.equal(badExpected.workbook.diagnostics[0].code, "foreign-format-error");

const refusedSource = "@sheet Missing [csv]\n-> missing.csv\n@sheet Report\n| =1+1 |";
const denied = [{ path: "missing.csv", error: "Permission denied" }];
const refusedExpected = expectedDocument(refusedSource, "denied");
assert.deepEqual(host.parseDocument(refusedSource, denied), refusedExpected);
const deniedDoc = host.open(refusedSource, false, denied);
try {
  assert.deepEqual(deniedDoc.snapshot(), refusedExpected);
  assert.equal(deniedDoc.summary().hasExternalSources, true);
  assert.equal(deniedDoc.replace(0, "@sheet X"), true);
  assert.equal(deniedDoc.summary().hasExternalSources, false);
  assert.equal(deniedDoc.replace(1, refusedSource), true);
  assert.deepEqual(deniedDoc.snapshot(), refusedExpected);
  assert.equal(deniedDoc.replace(2, refusedSource.replace("missing.csv", "unknown.csv")), false);
} finally {
  deniedDoc.close();
}
assert.throws(() => host.parseDocument(refusedSource, [{ ...denied[0], text: "unauthorized", resolvedPath: "/x" }]));

const invalidDeclarations = [
  "@sheet Native\n-> bad.csv\n| 2 |\n@sheet Good\n| 4 |",
  "@sheet Data [csv]\n-> https://example.invalid/data.csv\n-> workbook.cel\n-> wrong.json\n@sheet Good\n| 4 |",
  "@sheet Data [csv]\na,b\n1,2\n-> data.csv\n@sheet Good\n| 4 |"
];
for (const source of invalidDeclarations) {
  assert.deepEqual(host.externalRequests(source), []);
  assertDocument(source, host.parseDocument(source));
  const native = spawnSync("packages/core-rust/target/release/cello-document", ["parse"], { input: source, encoding: "utf8" });
  assert.equal(native.status, 0, native.stderr);
  assertDocument(source, JSON.parse(native.stdout));
}
const duplicate = "@sheet Data [csv]\n-> data.csv\n-> second.csv\n@sheet Good\n| 4 |";
assert.deepEqual(host.externalRequests(duplicate), ["data.csv"]);
const duplicateExpected = expectedDocument(duplicate, "duplicate");
assert.deepEqual(host.parseDocument(duplicate, [{ path: "data.csv", resolvedPath: duplicateExpected.dependencies[0].resolvedPath, text: "amount\n2\n" }]), duplicateExpected);
const absentDuplicate = expectedDocument(duplicate, "duplicate-denied");
assert.deepEqual(host.parseDocument(duplicate, [{ path: "data.csv", error: "missing" }]), absentDuplicate);
console.log("Invalid external declarations recover with exact maps and no unauthorized host requests.");

// A failed import must preserve neither a partial table nor an invalid
// dependency, but must keep subsequent independent sheets available.
for (const text of ["x\n" + "1,".repeat(1024) + "1\n", "x\n" + "1\n".repeat(100000)]) {
  const source = "@sheet Data [csv]\n-> data.csv\n@sheet Good\n| 4 |";
  const expected = expectedDocument(source, text.includes(",") ? "external-column-limit" : "external-row-limit");
  const actual = host.parseDocument(source, [{ path: "data.csv", resolvedPath: "/workspace/data.csv", text }]);
  assert.deepEqual(actual, expected);
  assert.equal(actual.workbook.sheets[0].rows.length, 0);
  assert.equal(actual.dependencies.length, 0);
  assert.equal(actual.workbook.sheets[1].rows[0].cells[0].value, 4);
}

// An existing read-only raw-data sheet may have additional literal rows.
const mixed = "@sheet Data [csv]\n-> data.csv\n4,5\n@sheet Good\n| 7 |";
const mixedExpected = expectedDocument(mixed, "mixed-external");
assert.deepEqual(host.externalRequests(mixed), ["data.csv"]);
assert.deepEqual(host.parseDocument(mixed, [{ path: "data.csv", resolvedPath: mixedExpected.dependencies[0].resolvedPath, text: "a,b\n1,2" }]), mixedExpected);

const externalFormat = "@sheet Data [csv]\r\n-> ./data.csv\r\n// preserve\r\n@sheet Report\r\n@header | A | B |\r\n| 2 | =A*3 |";
for (const layout of ["compact", "pretty"]) {
  const expected = host.formatSource(externalFormat, layout);
  assertFormat(externalFormat, layout, expected);
  assert.equal(host.formatSource(expected, layout), expected);
  const native = spawnSync("packages/core-rust/target/release/cello-edit", ["format", layout], { input: externalFormat, encoding: "utf8" });
  assert.equal(native.status, 0, native.stderr);
  assert.equal(native.stdout, expected);
}
console.log("Formatting preserves external declarations and needs no filesystem capability.");
