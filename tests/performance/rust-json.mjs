import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parseDocument, formatSource } from "../../dist/core/src/index.js";
import { makeFormatter } from "./rust-wasm-host.mjs";
const host=await makeFormatter(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
const cases=[
  ...["multi-json-bools-dates","multi-json-inventory","multi-mixed-csv-json-native","multi-mixed-markdown-json","format-matrix"].map(name=>[name,readFileSync("tests/e2e/fixtures/"+name+".cel","utf8")]),
  ["typed-json", '@sheet Data [json]\n[{"10":1,"2":2,"s":"2026-01-01","number":1e21,"boolean":true,"empty":null,"quoted":"a\\\"b"},{"10":0,"2":-0,"s":"😀","number":1e-7,"boolean":false}]'],
  ["empty-json", "@sheet Data [json]\n[]"],
  ["csv-escaped", '@sheet Data [csv]\nname,notes\n"Ana, Luis","quote ""here"""\nA"bc"d,"  x  "']
];
for(const [name,source] of cases){
  const expected=JSON.parse(JSON.stringify(parseDocument(source)));
  const native=spawnSync("packages/core-rust/target/release/cello-document",["parse"],{input:source,encoding:"utf8"});
  assert.equal(native.status,0,name+": "+native.stderr);
  assert.deepEqual(JSON.parse(native.stdout),expected,name);
  assert.deepEqual(host.parseDocument(source),expected,name+" WASM");
  for(const layout of ["compact","pretty"]){
    const result=spawnSync("packages/core-rust/target/release/cello-edit",["format",layout],{input:source,encoding:"utf8"});
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stdout,formatSource(source,{layout}),name);
  }
}
const dir=mkdtempSync(join(tmpdir(),"cello-json-"));
try {
  const data='[{"id":"a","total":2},{"id":"b","total":null}]';
  const file=join(dir,"data.json");writeFileSync(file,data);
  const source="@sheet Data [json]\n-> data.json\n@sheet Native\n| 1 |";
  const expected=parseDocument(source,{readExternalSource:()=>data});
  const result=spawnSync("packages/core-rust/target/release/cello-external",["data.json",expected.dependencies[0].resolvedPath,file],{input:source,encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),JSON.parse(JSON.stringify(expected)));
} finally{rmSync(dir,{recursive:true,force:true});}
writeFileSync("rust-experiment-results/json.json",JSON.stringify({passed:cases.map(([name])=>name),external:1},null,2));
const summary="\n## Phase 11: JSON and escaped delimited fields\n\nNative AST, source map, WASM and formatting parity: "+cases.length+" inline cases, plus one host-supplied JSON file.\n";
console.log(summary);appendFileSync("rust-experiment-results/summary.md",summary);
