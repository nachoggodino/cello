import assert from "node:assert/strict";
import { readFileSync,writeFileSync,appendFileSync } from "node:fs";
import { build } from "esbuild";
import { parse,evaluate } from "../../dist/core/src/index.js";
import { createFormulaWorkbook } from "./fixtures.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host=await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
const bundle=await build({entryPoints:["packages/core/src/shared/table-view-engine.ts"],bundle:true,format:"esm",platform:"node",write:false});
const {projectTableView,viewCell}=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const toRows=book=>book.sheets[0].rows.map((r,rowIndex)=>({rowIndex,header:r.kind==="header",cells:r.cells.map(c=>{const value=c.kind==="formula"?c.computed:c.value;return viewCell(value,typeof value==="string"?value:"");})}));
const rules=[{}, {}, {filter:">=10",sort:"desc"}];
const results=[];
for(const rows of [20,250,750,1500]){
  const source=createFormulaWorkbook(rows),ast=parse(source),session=host.open(source);
  try{
    const computed=await evaluate(ast);
    const projectedRows=toRows(computed);
    const expected=projectTableView(projectedRows,rules);
    const t0=performance.now();assert.deepEqual(session.projectEvaluated(0,rules),expected);const cold=performance.now()-t0;
    const timings={ts:[],rust:[]};
    for(let i=0;i<20;i++){
      let t=performance.now();const result=projectTableView(projectedRows,rules);timings.ts.push(performance.now()-t);
      t=performance.now();const actual=session.projectEvaluated(0,rules);timings.rust.push(performance.now()-t);
      assert.deepEqual(actual,result);
    }
    const p50=a=>a.slice(3).sort((a,b)=>a-b)[8];
    results.push({rows,cold,ts:p50(timings.ts),rust:p50(timings.rust)});
    const before=session.evaluateNumeric();
    assert.equal(session.edit(0,0,1,0,"9"),true);
    assert.deepEqual(session.projectEvaluated(0,rules),projectTableView(toRows(await evaluate(parse(session.source()))),rules));
    assert.notDeepEqual(session.evaluateNumeric(),before);
    assert.equal(session.undo(1),true);
    assert.deepEqual(session.evaluateNumeric(),before);
  }finally{session.close();}
}
const unsupported=host.open("@sheet S\n| 1 | =1/3 |");
try{assert.throws(()=>unsupported.projectEvaluated(0,[{}, {sort:"asc"}]));assert.throws(()=>unsupported.evaluateNumeric());}finally{unsupported.close();}
writeFileSync("rust-experiment-results/evaluated-views.json",JSON.stringify(results,null,2));
const lines=["","## Phase 24: revision-cached numeric formulas and evaluated views","","Cold includes evaluation; warm comparisons use already computed TS rows and the Rust revision cache.","","| Rows | WASM cold ms | TS warm p50 ms | WASM warm p50 ms |","| ---: | ---: | ---: | ---: |"];
for(const r of results)lines.push(`| ${r.rows} | ${r.cold.toFixed(3)} | ${r.ts.toFixed(3)} | ${r.rust.toFixed(3)} |`);
const summary=lines.join("\n")+"\n";console.log(summary);appendFileSync("rust-experiment-results/summary.md",summary);
