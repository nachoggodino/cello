import assert from "node:assert/strict";
import { readFileSync,writeFileSync,appendFileSync } from "node:fs";
import { createEditorSession } from "../../dist/editor-core/src/index.js";
import { formatSource } from "../../dist/core/src/index.js";
import { createNativeWorkbook,PERFORMANCE_SCENARIOS } from "./fixtures.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host=await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
const results=[];
for(const [name,shape] of Object.entries({...PERFORMANCE_SCENARIOS,stress:{rows:6250,columns:16}})){
  const source=formatSource(createNativeWorkbook(shape),{layout:"compact"});
  const ts=createEditorSession({source,sourceLayout:"compact"});
  const session=host.open(source);
  const snapshots=[];
  try{
    for(let i=0;i<35;i++){
      const replacement=i%2===0?"101":"102";
      snapshots.push(ts.getSnapshot().source);
      const result=ts.execute({type:"update-cell",address:{sheetIndex:0,rowIndex:1,colIndex:0},source:replacement,mode:"content"});
      assert.equal(result.ok,true,result.message);
      assert.equal(session.edit(session.revision,0,1,0,replacement),true);
      assert.equal(session.source(),result.source);
    }
    const before=session.historyBytes();
    const snapshotUtf8Bytes=snapshots.reduce((n,s)=>n+Buffer.byteLength(s),0);
    for(let i=0;i<35;i++){
      assert.equal(session.undo(session.revision),ts.undo("visual"));
      assert.equal(session.source(),ts.getSnapshot().source);
    }
    assert.equal(session.source(),source);
    assert.equal(session.historyBytes(),before);
    for(let i=0;i<35;i++){
      assert.equal(session.redo(session.revision),ts.redo("visual"));
      assert.equal(session.source(),ts.getSnapshot().source);
    }
    assert.equal(session.historyBytes(),before);
    results.push({name,cells:shape.rows*shape.columns,edits:35,snapshotUtf8Bytes,deltaUtf8Bytes:before});
  }finally{session.close();}
}
writeFileSync("rust-experiment-results/history.json",JSON.stringify(results,null,2));
const lines=["","## Phase 13: reversible source deltas","","Logical UTF-8 history payload, not measured JS heap or process RSS.","","| Cells | Edits | Full snapshots bytes | Delta bytes | Reduction |","| ---: | ---: | ---: | ---: | ---: |"];
for(const r of results)lines.push(`| ${r.cells} | ${r.edits} | ${r.snapshotUtf8Bytes} | ${r.deltaUtf8Bytes} | ${(100*(1-r.deltaUtf8Bytes/r.snapshotUtf8Bytes)).toFixed(3)}% |`);
const summary=lines.join("\n")+"\n";console.log(summary);appendFileSync("rust-experiment-results/summary.md",summary);
