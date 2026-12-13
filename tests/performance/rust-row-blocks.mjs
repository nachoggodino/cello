import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync,writeFileSync,appendFileSync } from "node:fs";
import { createNativeWorkbook } from "./fixtures.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host=await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
const results=[];
for(const rows of [250,1500,6250]){
  const source=createNativeWorkbook({rows,columns:16});
  const next=source.replace(/^\|([^|\r\n]*)\|/m,"| 9001 |");
  assert.notEqual(source,next);
  const r=spawnSync("packages/core-rust/target/release/cello-incremental",[],{input:JSON.stringify([source,next]),encoding:"utf8",maxBuffer:32*1024*1024});
  assert.equal(r.status,0,r.stderr);
  const data=JSON.parse(r.stdout);
  assert.equal(data.blocks,Math.ceil(rows/128));
  assert.equal(data.averageParsedBlocks,1);
  const full=host.open(source),incremental=host.open(source,true);
  try{
    for(const start of [0,126,127,128,255,rows-1,rows,rows+1].filter(n=>n<=rows+1)){
      assert.deepEqual(incremental.window(0,start,40),full.window(0,start,40));
    }
    assert.equal(incremental.replace(0,next),true);
    assert.equal(incremental.parsedBlocks,1);
    assert.equal(incremental.revision,1);
    assert.equal(incremental.replace(0,source),false);
    assert.equal(incremental.replace(1,"@sheet X [csv]\n@sheet X [csv]"),false);
    assert.equal(incremental.revision,1);
    const expected=host.open(next);
    try{assert.deepEqual(incremental.window(0,0,40),expected.window(0,0,40));}finally{expected.close();}
    const samples=[];
    for(let i=0;i<35;i++){
      const target=i%2?next:source;
      const t=performance.now();
      assert.equal(incremental.replace(incremental.revision,target),true);
      incremental.window(0,0,40);
      if(i>=5)samples.push(performance.now()-t);
    }
    samples.sort((a,b)=>a-b);
    results.push({...data,rows,wasmUpdateWindowMs:samples[14]});
    // Both storage modes expose the same session, mutation and history ABI.
    const before=incremental.source();
    const rev=incremental.revision;
    assert.equal(incremental.edit(rev,0,1,0,"777"),true);
    assert.equal(incremental.parsedBlocks,0);
    assert.equal(incremental.undo(rev+1),true);
    assert.equal(incremental.source(),before);
    assert.equal(incremental.redo(rev+2),true);
    assert(incremental.window(0,1,1)[0].cells[0].raw==="777");
    const fallback="@tone important [bold]\n"+source;
    assert.equal(incremental.replace(incremental.revision,fallback),true);
    assert.equal(incremental.parsedBlocks,0);
    assert.equal(incremental.source(),fallback);
    assert.equal(incremental.replace(incremental.revision,source),true);
    assert.equal(incremental.parsedBlocks,data.blocks);
  }finally{incremental.close();full.close();}
  assert.throws(()=>incremental.window(0,0,1));
}
// A recoverable native identity error must remain editable. Partitioning
// cannot represent cross-sheet diagnostics, so the same session uses full
// storage until the user resolves the collision.
{
  const source="@sheet X\n@header | A |\n|1|";
  const ambiguous=source+"\n@sheet X\n@header | A |\n|2|";
  const incremental=host.open(source,true),full=host.open(ambiguous);
  try{
    assert.equal(incremental.replace(0,ambiguous),true);
    assert.equal(incremental.revision,1);
    assert.equal(incremental.parsedBlocks,0);
    assert.equal(incremental.source(),ambiguous);
    assert.deepEqual(incremental.window(0,0,1),full.window(0,0,1));
    assert.deepEqual(incremental.window(1,0,1),full.window(1,0,1));
    assert.equal(incremental.replace(1,source),true);
    assert.equal(incremental.revision,2);
    assert.equal(incremental.parsedBlocks,1);
  }finally{incremental.close();full.close();}
}
writeFileSync("rust-experiment-results/row-blocks.json",JSON.stringify(results,null,2));
const lines=["","## Phase 35: row-block incremental parsing","","| Rows | Blocks | Full parse ms | Incremental ms | Blocks reparsed | WASM replace + 40 rows ms |","| ---: | ---: | ---: | ---: | ---: | ---: |"];
for(const r of results)lines.push(`| ${r.rows} | ${r.blocks} | ${r.fullMs.toFixed(3)} | ${r.incrementalMs.toFixed(3)} | ${r.averageParsedBlocks} | ${r.wasmUpdateWindowMs.toFixed(3)} |`);
const summary=lines.join("\n")+"\n";console.log(summary);appendFileSync("rust-experiment-results/summary.md",summary);
