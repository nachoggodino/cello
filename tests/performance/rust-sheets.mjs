import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createEditorSession } from "../../dist/editor-core/src/index.js";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host=await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
for(const layout of ["compact","pretty"]){
  const source="@sheet One\n| 1 |\n\n@sheet Sheet3\n| 😀 |";
  const ts=createEditorSession({source,sourceLayout:layout}),rs=host.open(source);
  try{
    for(const [command,apply] of [
      [{type:"add-sheet"},()=>rs.appendSheet(rs.revision,layout)],
      [{type:"remove-sheet",sheetIndex:2},()=>rs.removeSheet(rs.revision,2,layout)],
      [{type:"remove-sheet",sheetIndex:1},()=>rs.removeSheet(rs.revision,1,layout)]
    ]){
      const expected=ts.execute(command);
      assert.equal(expected.ok,true,expected.message);
      assert.equal(apply(),true,JSON.stringify(command));
      assert.equal(rs.source(),expected.source,JSON.stringify(command));
    }
    assert.equal(rs.removeSheet(rs.revision,0,layout),false);
    for(let i=0;i<3;i++){assert.equal(rs.undo(rs.revision),ts.undo("visual"));assert.equal(rs.source(),ts.getSnapshot().source);}
    assert.equal(rs.source(),source);
  }finally{rs.close();}
}
console.log("Sheet addition/removal, generated name collision and reversible history parity passed.");
