import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync,appendFileSync } from "node:fs";
import { createNativeWorkbook } from "./fixtures.mjs";
const results=[];
for(const rows of [250,1500,6250]){
  const source=createNativeWorkbook({rows,columns:16});
  const next=source.replace(/^\|([^|\r\n]*)\|/m,"| 9001 |");
  assert.notEqual(source,next);
  const r=spawnSync("packages/core-rust/target/release/cello-row-blocks",[],{input:JSON.stringify([source,next]),encoding:"utf8",maxBuffer:32*1024*1024});
  assert.equal(r.status,0,r.stderr);
  const data=JSON.parse(r.stdout);
  assert.equal(data.blocks,Math.ceil(rows/128));
  assert.equal(data.averageParsedBlocks,1);
  results.push({...data,rows});
}
writeFileSync("rust-experiment-results/row-blocks.json",JSON.stringify(results,null,2));
const lines=["","## Phase 35: row-block incremental parsing","","| Rows | Blocks | Full parse ms | Incremental ms | Blocks reparsed |","| ---: | ---: | ---: | ---: | ---: |"];
for(const r of results)lines.push(`| ${r.rows} | ${r.blocks} | ${r.fullMs.toFixed(3)} | ${r.incrementalMs.toFixed(3)} | ${r.averageParsedBlocks} |`);
const summary=lines.join("\n")+"\n";console.log(summary);appendFileSync("rust-experiment-results/summary.md",summary);
