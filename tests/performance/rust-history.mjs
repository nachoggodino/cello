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
// The canonical delta history implements both editor modes, grouped typing,
 // explicit revision checks and the same history limit as the reference store.
for(const incremental of [false,true]){
  const original="@sheet S\n@header |A|B|\n|😀|2|";
  const ts=createEditorSession({source:original,historyLimit:2});
  const session=host.open(original,incremental);
  try{
    assert.equal(session.setHistoryLimit(2),true);
    function parity(){
      const snapshot=ts.getSnapshot();
      assert.equal(session.source(),snapshot.source);
      assert.equal(session.revision,snapshot.revision);
      for(const mode of ["source","visual"]){
        const {undoDepth,redoDepth}=snapshot.histories[mode];
        assert.deepEqual(session.historyDepth(mode),{undoDepth,redoDepth});
      }
    }
    function source(value,history="push",historyGroup){
      const next=original.replace("😀",value);
      assert.equal(session.setSource(session.revision,next,history,historyGroup),true);
      assert.equal(ts.setSource(next,{history,historyGroup}).ok,true);
      parity();
    }
    function travel(mode,redo=false){
      const action=redo?"redo":"undo";
      assert.equal(session[action](session.revision,mode),ts[action](mode));
      parity();
    }
    source("é","push","typing");source("東京","merge","typing");
    travel("visual");travel("source");travel("source",true);
    source("abc");source("def");source("ghi");
    travel("source");travel("source");travel("source");
    travel("source",true);
    const command={type:"update-cell",address:{sheetIndex:0,rowIndex:1,colIndex:0},source:"9",mode:"content"};
    assert.equal(ts.execute(command).ok,true);
    assert.equal(session.edit(session.revision,0,1,0,"9"),true);
    parity();travel("visual");travel("visual",true);
    source("abc","push","same");source("9","merge","same");
    travel("source");travel("source",true);
    assert.equal(session.setSource(0,original),false);
    assert.equal(session.setSource(session.revision,"@sheet X [csv]\n@sheet X [csv]"),false);
    parity();
    ts.replaceExternalSource(original);
    assert.equal(session.replace(session.revision,original),true);parity();
  }finally{session.close();}
}
// Host history is independent of parser support and preserves every UTF-16
// code unit, even during incomplete source edits and grouped no-op changes.
const detached=host.open("@sheet S\n|1|");
try{
  assert.equal(detached.detachHistory(),true);
  assert.equal(detached.edit(0,0,0,0,"2"),true);
  assert.equal(detached.historyBytes(),0);
  assert.equal(detached.undo(1),false);
}finally{detached.close();}
const history=host.createHistory(3);
try{
  const a="@sheet S\n|😀|",b="@sheet S\n|\ud83d",c="@sheet S\n|";
  assert.equal(history.record(a,b,"source","push","typing"),true);
  assert.equal(history.record(b,c,"source","merge","typing"),true);
  assert.deepEqual(history.depth("source"),{undoDepth:1,redoDepth:0});
  assert.equal(history.travel(c,"source",false),a);
  assert.equal(history.travel(a,"source",true),c);
  assert.equal(history.record(c,b,"visual"),true);
  assert.deepEqual(history.depth("source"),{undoDepth:0,redoDepth:0});
  assert.equal(history.travel(b,"visual",false),c);
  assert.equal(history.travel(c,"visual",true),b);
  assert.equal(history.record(b,"","source"),true);
  assert.equal(history.travel("","source",false),b);
  assert.equal(history.travel(b,"source",true),"");
  history.clear();
  assert.equal(history.travel("","source",false),undefined);
}finally{history.close();}
// The actual session transfers startup history once WASM becomes available.
for(const undoBeforeLoad of [false,true]){
  const original="@sheet S\n|1|", a="@sheet S\n|2|", b="@sheet S\n|3|", c="@sheet S\n|3|4";
  let loaded=false, handle;
  const reference=createEditorSession({source:original,historyLimit:3});
  const session=createEditorSession({source:original,historyLimit:3,experimentalBackend:{
    tryCommand:()=>undefined,
    createHistory:limit=>loaded?(handle=host.createHistory(limit)):undefined
  }});
  function both(method,...args){
    const expected=reference[method](...args),actual=session[method](...args);
    assert.deepEqual(actual,expected,method);
    assert.deepEqual(session.getSnapshot(),reference.getSnapshot(),method);
  }
  try{
    both("setSource",a,{history:"push"});
    both("setSource",b,{history:"merge",historyGroup:"typing"});
    if(undoBeforeLoad)both("undo","source");
    loaded=true;session.refreshBackend();
    assert.ok(handle);
    assert.deepEqual(session.getSnapshot(),reference.getSnapshot());
    if(undoBeforeLoad)both("redo","source");
    both("setSource",c,{history:"merge",historyGroup:"typing"});
    both("undo","source");both("redo","source");
    both("replaceExternalSource",original);
    assert.deepEqual(handle.depth("source"),{undoDepth:0,redoDepth:0});
    both("execute",{type:"update-cell",address:{sheetIndex:0,rowIndex:0,colIndex:0},source:"9",mode:"content"});
    assert.deepEqual(handle.depth("visual"),{undoDepth:1,redoDepth:0});
    both("undo","visual");both("redo","visual");
  }finally{handle?.close();}
}
writeFileSync("rust-experiment-results/history.json",JSON.stringify(results,null,2));
const lines=["","## Phase 13: reversible source deltas","","Logical UTF-8 history payload, not measured JS heap or process RSS.","","| Cells | Edits | Full snapshots bytes | Delta bytes | Reduction |","| ---: | ---: | ---: | ---: | ---: |"];
for(const r of results)lines.push(`| ${r.cells} | ${r.edits} | ${r.snapshotUtf8Bytes} | ${r.deltaUtf8Bytes} | ${(100*(1-r.deltaUtf8Bytes/r.snapshotUtf8Bytes)).toFixed(3)}% |`);
const summary=lines.join("\n")+"\n";console.log(summary);appendFileSync("rust-experiment-results/summary.md",summary);
