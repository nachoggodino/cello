import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { parseDocument, formatSource } from "../../dist/core/src/index.js";
import { makeFormatter } from "./rust-wasm-host.mjs";
const host = await makeFormatter(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
const cases = [
  ...["multi-csv-noheader-coords", "multi-csv-regional-rollup", "multi-excel-budget-rollup", "multi-markdown-scoreboard", "multi-semicolon-custom-delim", "multi-tsv-ops-rollup"].map(name => [name, readFileSync("tests/e2e/fixtures/" + name + ".cel", "utf8")]),
  ["quoted-csv", '@sheet Data [csv]\r\nname,amount\r\n"Ana, Luis",12\r\n"TRUE", 1\r\n'],
  ["unclosed-quote", '@sheet Data [csv]\r\nname,amount\r\n"Ana, Luis,12\r\nMadrid,5\r\n@sheet Report\r\n| =1+1 |']
];
for (const [name, source] of cases) {
  const expected = JSON.parse(JSON.stringify(parseDocument(source)));
  const native = spawnSync("packages/core-rust/target/release/cello-document", ["parse"], { input: source, encoding: "utf8" });
  assert.equal(native.status, 0, name + native.stderr);
  assert.deepEqual(JSON.parse(native.stdout), expected, name);
  assert.deepEqual(host.parseDocument(source), expected, name + " WASM");
  for (const layout of ["compact","pretty"]) {
    const result = spawnSync("packages/core-rust/target/release/cello-edit", ["format",layout], { input: source, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, formatSource(source, {layout}), name);
  }
}
const external = ["external-source", "multi-external-firstsheet"];
for (const name of external) {
  const source = readFileSync("tests/e2e/fixtures/" + name + ".cel", "utf8");
  const path = source.match(/^-> (.+)$/m)[1].trim();
  const expected = parseDocument(source, { readExternalSource: (requested) => { assert.equal(requested, path); return readFileSync(path, "utf8"); } });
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
writeFileSync("rust-experiment-results/foreign.json",JSON.stringify({inline:cases.map(([name])=>name),external},null,2));
const summary = "\n## Phase 9: foreign sheets\n\nExact inline native document, WASM and formatting parity: " + cases.length + " cases; host-supplied external parity: " + external.length + " cases.\n";
console.log(summary); appendFileSync("rust-experiment-results/summary.md",summary);

const badExternalSource="@sheet Data [csv]\n-> data.csv\n@sheet Report\n| =1+1 |";
const badExternalText='name,amount\n"Ana, Luis,12\nMadrid,5\n';
const badExpected=parseDocument(badExternalSource,{readExternalSource:()=>badExternalText});
const badDependency=badExpected.dependencies[0];
assert.deepEqual(host.parseDocument(badExternalSource,[{path:"data.csv",resolvedPath:badDependency.resolvedPath,text:badExternalText}]),badExpected);
assert.equal(badExpected.workbook.diagnostics[0].code,"foreign-format-error");

const refusedSource="@sheet Missing [csv]\n-> missing.csv\n@sheet Report\n| =1+1 |";
const denied=[{path:"missing.csv",error:"Permission denied"}];
const refusedExpected=parseDocument(refusedSource,{readExternalSource:()=>{throw new Error("Permission denied");}});
assert.deepEqual(host.parseDocument(refusedSource,denied),refusedExpected);
const deniedDoc=host.open(refusedSource,false,denied);
try{
  assert.deepEqual(deniedDoc.snapshot(),refusedExpected);
  assert.equal(deniedDoc.summary().hasExternalSources,true);
  assert.equal(deniedDoc.replace(0,"@sheet X"),true);
  assert.equal(deniedDoc.summary().hasExternalSources,false);
  assert.equal(deniedDoc.replace(1,refusedSource),true);
  assert.deepEqual(deniedDoc.snapshot(),refusedExpected);
  assert.equal(deniedDoc.replace(2,refusedSource.replace("missing.csv","unknown.csv")),false);
}finally{deniedDoc.close();}
assert.throws(()=>host.parseDocument(refusedSource,[{...denied[0],text:"unauthorized",resolvedPath:"/x"}]));

const invalidDeclarations=[
  "@sheet Native\n-> bad.csv\n| 2 |\n@sheet Good\n| 4 |",
  "@sheet Data [csv]\n-> https://example.invalid/data.csv\n-> workbook.cel\n-> wrong.json\n@sheet Good\n| 4 |",
  "@sheet Data [csv]\na,b\n1,2\n-> data.csv\n@sheet Good\n| 4 |",
];
for(const source of invalidDeclarations){
  const expected=parseDocument(source,{readExternalSource(){throw Error("must not read invalid source");}});
  assert.deepEqual(host.externalRequests(source),[]);
  assert.deepEqual(host.parseDocument(source),expected,source);
  const native=spawnSync("packages/core-rust/target/release/cello-document",["parse"],{input:source,encoding:"utf8"});
  assert.equal(native.status,0,native.stderr);
  assert.deepEqual(JSON.parse(native.stdout),expected,source);
}
const duplicate="@sheet Data [csv]\n-> data.csv\n-> second.csv\n@sheet Good\n| 4 |";
assert.deepEqual(host.externalRequests(duplicate),["data.csv"]);
const duplicateExpected=parseDocument(duplicate,{readExternalSource(path){assert.equal(path,"data.csv");return "amount\n2\n";}});
assert.deepEqual(host.parseDocument(duplicate,[{path:"data.csv",resolvedPath:duplicateExpected.dependencies[0].resolvedPath,text:"amount\n2\n"}]),duplicateExpected);
const absentDuplicate=parseDocument(duplicate,{readExternalSource(path){assert.equal(path,"data.csv");throw Error("missing");}});
assert.deepEqual(host.parseDocument(duplicate,[{path:"data.csv",error:"missing"}]),absentDuplicate);
console.log("Invalid external declarations recover with exact maps and no unauthorized host requests.");

// A failed import must preserve neither a partial table nor an invalid
// dependency, but must keep subsequent independent sheets available.
for(const text of ["x\n"+"1,".repeat(1024)+"1\n","x\n"+"1\n".repeat(100000)]){
  const source="@sheet Data [csv]\n-> data.csv\n@sheet Good\n| 4 |";
  const expected=parseDocument(source,{readExternalSource:()=>text});
  const actual=host.parseDocument(source,[{path:"data.csv",resolvedPath:"/workspace/data.csv",text}]);
  assert.deepEqual(actual,expected);
  assert.equal(actual.workbook.sheets[0].rows.length,0);
  assert.equal(actual.dependencies.length,0);
  assert.equal(actual.workbook.sheets[1].rows[0].cells[0].value,4);
}

// An existing read-only raw-data sheet may have additional literal rows.
const mixed="@sheet Data [csv]\n-> data.csv\n4,5\n@sheet Good\n| 7 |";
const mixedExpected=parseDocument(mixed,{readExternalSource:()=>"a,b\n1,2"});
assert.deepEqual(host.externalRequests(mixed),["data.csv"]);
assert.deepEqual(host.parseDocument(mixed,[{path:"data.csv",resolvedPath:mixedExpected.dependencies[0].resolvedPath,text:"a,b\n1,2"}]),mixedExpected);

const externalFormat="@sheet Data [csv]\r\n-> ./data.csv\r\n// preserve\r\n@sheet Report\r\n@header | A | B |\r\n| 2 | =A*3 |";
for(const layout of ["compact","pretty"]){
  const expected=formatSource(externalFormat,{layout});
  assert.equal(host.formatSource(externalFormat,layout),expected);
  assert.equal(host.formatSource(expected,layout),expected);
  const native=spawnSync("packages/core-rust/target/release/cello-edit",["format",layout],{input:externalFormat,encoding:"utf8"});
  assert.equal(native.status,0,native.stderr);
  assert.equal(native.stdout,expected);
}
console.log("Formatting preserves external declarations and needs no filesystem capability.");
