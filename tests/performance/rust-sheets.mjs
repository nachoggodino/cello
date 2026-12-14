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

for(const layout of ["compact","pretty"]){
  for(const source of ["| 1 | 2 |", "// keep\r\n@header | A | B |\r\n| 2 | =A*3 |"]){
    for(const [command,apply] of [
      [{type:"rename-sheet",sheetIndex:0,name:"Renamed"},rs=>rs.renameSheet(0,0,"Renamed",layout)],
      [{type:"set-sheet-columns",sheetIndex:0,mode:"fit"},rs=>rs.setSheetLayout(0,0,"columns",true,layout)],
      [{type:"add-sheet"},rs=>rs.appendSheet(0,layout)]
    ]){
      const ts=createEditorSession({source,sourceLayout:layout}),rs=host.open(source);
      try{
        const expected=ts.execute(command);
        assert.equal(expected.ok,true,expected.message);
        assert.equal(apply(rs),true,JSON.stringify(command));
        assert.equal(rs.source(),expected.source,source+" "+JSON.stringify(command));
        assert.equal(rs.undo(rs.revision),true);
        assert.equal(rs.source(),source);
      }finally{rs.close();}
    }
  }
}
console.log("Implicit sheet materialization, source preservation and undo parity passed.");

const unchanged=host.open("| 1 | 2 |");
try {
  assert.equal(unchanged.renameSheet(0,0,"Sheet1"),true);
  assert.equal(unchanged.setSheetLayout(0,0,"columns",false),true);
  assert.equal(unchanged.source(),"| 1 | 2 |");
  assert.equal(unchanged.revision,0);
} finally {unchanged.close();}
