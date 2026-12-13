import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { build } from "esbuild";
import { parse,evaluate } from "../../dist/core/src/index.js";
import { createFormulaWorkbook } from "./fixtures.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host=await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
const bundle=await build({entryPoints:["packages/core/src/shared/table-view-engine.ts"],bundle:true,format:"esm",platform:"node",write:false});
const {projectTableView,viewCell}=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const flatten=b=>b.sheets.flatMap((s,sheet)=>s.rows.flatMap((r,row)=>r.cells.flatMap((c,col)=>c.kind==="formula"?[{sheet,row,col,value:c.computed}]:[])));
const rows=b=>b.sheets[0].rows.map((r,rowIndex)=>({rowIndex,header:r.kind==="header",cells:r.cells.map(c=>{const v=c.kind==="formula"?c.computed:c.value;return viewCell(v,typeof v==="string"?v:"");})}));
for(const source of [createFormulaWorkbook(250),"@sheet S\n| 2 | =1/3 | =TRUE() | =1/0 |\n| 3 | =AVERAGE(A1:A2) | =FALSE() | =1+1 |"]){
  const rs=host.open(source);
  const rules=[{}, {filter:">=0",sort:"desc"}];
  try{
    const b=await evaluate(parse(source)),values=flatten(b);
    assert.throws(()=>rs.projectEvaluated(0,rules));
    assert.equal(rs.setComputed(1,values),false);
    assert.equal(rs.setComputed(0,values.slice(1)),false);
    assert.equal(rs.setComputed(0,[...values,values[0]]),false);
    assert.equal(rs.setComputed(0,values),true);
    assert.deepEqual(rs.projectEvaluated(0,rules),projectTableView(rows(b),rules));
    assert.equal(rs.setComputed(0,[]),false);
    assert.deepEqual(rs.projectEvaluated(0,rules),projectTableView(rows(b),rules));
    const row=source.includes("@header")?1:0;
    assert.equal(rs.edit(0,0,row,0,"9"),true);
    assert.throws(()=>rs.projectEvaluated(0,rules));
    assert.equal(rs.setComputed(0,values),false);
    const updated=await evaluate(parse(rs.source()));
    assert.equal(rs.setComputed(1,flatten(updated)),true);
    assert.deepEqual(rs.projectEvaluated(0,rules),projectTableView(rows(updated),rules));
    assert.equal(rs.undo(1),true);
    assert.throws(()=>rs.projectEvaluated(0,rules));
  }finally{rs.close();}
}
console.log("HyperFormula host snapshots: parity, stale revisions, complete addresses, invalidation and error values passed.");
