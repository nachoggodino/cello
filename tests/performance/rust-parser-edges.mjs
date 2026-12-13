import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { parseDocument } from "../../dist/core/src/index.js";
import { makeFormatter } from "./rust-wasm-host.mjs";
const host=await makeFormatter(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
const sources=[
  "@sheet Métricas\n| 1 |\n@sheet 東京\n| 2 |",
  "@tone Ágil [bold]\n@sheet S\n| x[tone:Ágil] |",
  "@sheet S\n| 0xff | 0XFF | 0b101 | 0O77 | 0x | 0b2 |",
  "@sheet S\n| 0x20000000000001 | 0x20000000000003 | 0x"+"f".repeat(300)+" |",
  "@sheet S\n@header nonsense\n@defaults\n| x |",
  "@sheet S\n| 1 |\n@header invalid\n@defaults invalid",
  "@header invalid\n@sheet S\n| 1 |",
  "@sheet Café\n|1|\n@sheet Café\n|2|",
  "@tone Café [bold]\n@tone Café [italic]\n@sheet S\n|1|",
  "@sheet Z\n|1|\n@sheet Café\n|2|\n@sheet Z\n|3|\n@sheet Café\n|4|\n@tone X [bold]\n@width X [fit]\n@tone X [italic]",
  "|1|\n@sheet Sheet1\n|2|"
];
for(const source of sources){
  const expected=JSON.parse(JSON.stringify(parseDocument(source)));
  const result=spawnSync("packages/core-rust/target/release/cello-document",["parse"],{input:source,encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),expected,source);
  assert.deepEqual(host.parseDocument(source),expected,source);
}
for(const source of ["@sheet Café [csv]\na,b\n1,2\n@sheet Café [csv]\na,b\n3,4"]){
  const result=spawnSync("packages/core-rust/target/release/cello-document",["parse"],{input:source,encoding:"utf8"});
  assert.equal(result.status,2,"foreign duplicate identity still requires host/format parity");
  assert.throws(()=>host.parseDocument(source));
}
console.log("Unicode collision diagnostics, radix inference, exact rounding and recoverable native directive warnings passed.");
