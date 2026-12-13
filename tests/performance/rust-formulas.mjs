import assert from "node:assert/strict";
import { readFileSync,writeFileSync,appendFileSync } from "node:fs";
import { parse,evaluate } from "../../dist/core/src/index.js";
import { createFormulaWorkbook } from "./fixtures.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host=await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
const flatten=book=>book.sheets.flatMap((s,sheet)=>s.rows.flatMap((r,row)=>r.cells.flatMap((c,col)=>c.kind==="formula"?[{sheet,row,col,value:c.computed}]:[])));
const fixtures=[
  "@sheet S\n@header | Qty | Price | Total |\n| 2 | 4.5 | =Qty*Price |\n| 3 | 2 | =(Qty+1)*Price |\n| 4 | 1 | =SUM(C2:C3) |",
  "@sheet S\n| =2+3*4 | =A1/2 |\n| =SUM(A1:B1) | =-A1+2 |",
  "@sheet A\n| =1+2 |\n@sheet B\n| 3 | =A1*2 |",
  createFormulaWorkbook(20)
];
for(const source of fixtures){
  const session=host.open(source);
  try{
    const expected=await evaluate(parse(source));
    assert.equal(expected.diagnostics.length,0);
    assert.deepEqual(session.evaluateNumeric(),flatten(expected));
  }finally{session.close();}
}
for(const formula of ["=1/3","=1/0","=A1","=AVERAGE(A1:A2)","=Unknown+1","=0.1+0.2","=Other!A1"]){
  const session=host.open("@sheet S\n| "+formula+" |");
  try{assert.throws(()=>session.evaluateNumeric(),undefined,formula);assert.equal(session.revision,0);}finally{session.close();}
}
const results=[];
for(const rows of [20,250,750,1500]){
  const source=createFormulaWorkbook(rows),ast=parse(source),session=host.open(source);
  try{
    assert.deepEqual(session.evaluateNumeric(),flatten(await evaluate(ast)));
    const times={ts:[],rust:[]};
    for(let i=0;i<8;i++){
      let t=performance.now();const expected=flatten(await evaluate(ast));times.ts.push(performance.now()-t);
      // Fresh parsed session for every sample: do not compare a cached Rust
      // calculation with a freshly constructed HyperFormula engine.
      const fresh=host.open(source);
      try{
        t=performance.now();const actual=fresh.evaluateNumeric();times.rust.push(performance.now()-t);
        assert.deepEqual(actual,expected);
      }finally{fresh.close();}
    }
    const p50=a=>a.slice(2).sort((a,b)=>a-b)[2];
    results.push({rows,formulas:rows*2,ts:p50(times.ts),wasm:p50(times.rust)});
  }finally{session.close();}
}
writeFileSync("rust-experiment-results/formulas.json",JSON.stringify(results,null,2));
const lines=["","## Phase 20: bounded numeric formula engine","","| Rows | Formula cells | TS p50 ms | WASM p50 ms |","| ---: | ---: | ---: | ---: |"];
for(const r of results)lines.push(`| ${r.rows} | ${r.formulas} | ${r.ts.toFixed(3)} | ${r.wasm.toFixed(3)} |`);
const summary=lines.join("\n")+"\n";console.log(summary);appendFileSync("rust-experiment-results/summary.md",summary);
