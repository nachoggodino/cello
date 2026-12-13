import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse,evaluate } from "../../dist/core/src/index.js";
import { createEditorSession } from "../../dist/editor-core/src/index.js";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host=await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
for(const layout of ["compact","pretty"]){
  const source="@sheet S\r\n@header | Qty | Value |\r\n| 2 | 4 |\r\n// preserve\r\n| 3 | 5 |";
  const ts=createEditorSession({source,sourceLayout:layout}),rs=host.open(source);
  const tokens=["=Qty*2","=Qty/3[bold]","7[italic][tone:ok]","😀",""];
  try{
    for(const token of tokens){
      const command={type:"update-cell",address:{sheetIndex:0,rowIndex:1,colIndex:1},source:token,mode:"source"};
      const expected=ts.execute(command);
      assert.equal(expected.ok,true,expected.message);
      assert.equal(rs.editToken(rs.revision,0,1,1,token,layout),true,token);
      assert.equal(rs.source(),expected.source,token);
      const computed=await evaluate(parse(rs.source()));
      const values=computed.sheets.flatMap((s,sheet)=>s.rows.flatMap((r,row)=>r.cells.flatMap((c,col)=>c.kind==="formula"?[{sheet,row,col,value:c.computed}]:[])));
      assert.equal(rs.setComputed(rs.revision,values),true);
    }
    for(let i=0;i<tokens.length;i++){assert.equal(rs.undo(rs.revision),ts.undo("visual"));assert.equal(rs.source(),ts.getSnapshot().source);}
  }finally{rs.close();}
}
console.log("Formula source and styled cell edits: TypeScript source/history parity with HyperFormula evaluation.");
