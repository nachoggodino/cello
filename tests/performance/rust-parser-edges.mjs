import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { parseDocument,formatSource } from "../../dist/core/src/index.js";
import { makeWasmHost } from "./rust-wasm-host.mjs";
const host=await makeWasmHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
const sources=[
  "@sheet S\n| 0xff | 0XFF | 0b101 | 0O77 | 0x | 0b2 |",
  "@sheet S\n| 0x20000000000001 | 0x20000000000003 | 0x"+"f".repeat(300)+" |",
  "@sheet S\n@header nonsense\n@defaults\n| x |",
  "@sheet S\n| 1 |\n@header invalid\n@defaults invalid",
  "@header invalid\n@sheet S\n| 1 |"
];
for(const source of sources){
  const expected=JSON.parse(JSON.stringify(parseDocument(source)));
  const result=spawnSync("packages/core-rust/target/release/cello-document",["parse"],{input:source,encoding:"utf8"});
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),expected,source);
  assert.deepEqual(host.parseDocument(source),expected,source);
}
console.log("Radix inference, exact rounding and recoverable native directive warnings passed.");
