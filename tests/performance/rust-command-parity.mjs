import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createEditorSession } from "../../dist/editor-core/src/index.js";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const host=await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
for(const layout of ["compact","pretty"]){
  const source="@sheet S\r\n@header | A | B |\r\n| 1 | 2 |\r\n// preserve\r\n| 3 | 4 |";
  const ts=createEditorSession({source,sourceLayout:layout}),rs=host.open(source);
  const commands=[
    [{type:"update-cell",address:{sheetIndex:0,rowIndex:1,colIndex:0},source:"",mode:"content"},()=>rs.edit(rs.revision,0,1,0,"",layout)],
    [{type:"update-cell",address:{sheetIndex:0,rowIndex:1,colIndex:0},source:"7",mode:"content"},()=>rs.edit(rs.revision,0,1,0,"7",layout)],
    [{type:"rename-sheet",sheetIndex:0,name:"Renamed"},()=>rs.renameSheet(rs.revision,0,"Renamed")],
    [{type:"add-column",sheetIndex:0,afterColIndex:0},()=>rs.insertColumn(rs.revision,0,0,layout)],
    [{type:"add-column",sheetIndex:0},()=>rs.insertColumn(rs.revision,0,undefined,layout)]
  ];
  try{
    for(const [command,run] of commands){
      const expected=ts.execute(command);
      assert.equal(expected.ok,true,expected.message);
      assert.equal(run(),true,JSON.stringify(command));
      assert.equal(rs.source(),expected.source,JSON.stringify(command));
    }
    for(let i=0;i<commands.length;i++){assert.equal(rs.undo(rs.revision),ts.undo("visual"));assert.equal(rs.source(),ts.getSnapshot().source);}
    assert.equal(rs.source(),source);
  }finally{rs.close();}
}
console.log("Clear, explicit blank edit, rename and column insertion differential parity passed.");
