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
  "|1|\n@sheet Sheet1\n|2|",
  "@sheet Métricas [unknown][columns:invalid][rows:bad]\n| 1 | 2 |",
  "@sheet S [columns:fit][unknown][rows:wrap]\n| 1 |",
  "@sheet [bold]\n@tone Missing\n@width [fit]\n@height Note [height:3]\n| 1 |",
  "@sheet First\n|1|\n@sheet [italic]\n@tone [bold]\n|2|\n@sheet Last\n|3|",
  "@sheet S [csv][tsv]\nname,value\nMadrid,1",
  "@sheet S [csv:custom]\nname,value\nMadrid,1",
  "@sheet S [é]\nnameévalue\nMadridé1",
  "@sheet S [;:ignored:noheader]\nMadrid;1",
  "@sheet S\n| 1 | 2",
  "@sheet S\n| 😀 | 2 | 3\n|\n||",
  "@sheet S\n@header | A | B\n@defaults | 7 | 8\n|",
  "@sheet S\n@header Foo | B |\n| 2 | =1[height:2] |",
  "@sheet S\n@header| A | B |\n| =A1[fit] | =B1[normal] |",
  "@sheet S\n@header | A | B |\n@defaults | =1[width:3ch] | |\n| | =2[height:3][italic] |"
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
console.log("Unicode identity, radix inference, declaration recovery and sheet-format selection passed.");

assert.throws(()=>host.formatSource("@sheet S\n| 1 | 2","compact"));
console.log("Incomplete rows and wrong-scope formula modifiers recover without losing source.");
