import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createEditorSession } from "../../dist/editor-core/src/index.js";
import { parse } from "../../dist/core/src/index.js";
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
for(const layout of ["compact","pretty"]){
  for(const source of [
    "@sheet S\r\n@header | A | B |\r\n| 1 | 2 |\r\n// preserve\r\n@sheet T\r\n| 3 |",
    "@sheet S\n@view Existing | @sort asc |\n// preserve\n@header | A | B |\n| 1 | 2 |",
    "@header | A | B |\n| 1 | 2 |"
  ]){
    const ts=createEditorSession({source,sourceLayout:layout}),rs=host.open(source);
    try{
      const columns=[{filter:"a|b @sort",sort:"asc"},{filter:"line\nbreak"},{}];
      const command={type:"save-view",sheetIndex:0,name:"  My view  ",columns};
      const expected=ts.execute(command);
      assert.equal(expected.ok,true,expected.message);
      assert.equal(rs.saveView(rs.revision,0,command.name,columns,layout),true,source);
      assert.equal(rs.source(),expected.source);
      const revision=rs.revision;
      assert.equal(rs.saveView(revision-1,0,"Stale",[],layout),false);
      assert.equal(rs.saveView(revision,0,"my VIEW",[],layout),false);
      assert.equal(rs.saveView(revision,0,"Invalid",[{sort:"asc"},{sort:"desc"}],layout),false);
      assert.equal(rs.revision,revision);
      assert.equal(rs.source(),expected.source);
      assert.equal(rs.undo(revision),ts.undo("visual"));
      assert.equal(rs.source(),source);
      assert.equal(rs.redo(rs.revision),ts.redo("visual"));
      assert.equal(rs.source(),expected.source);
    }finally{rs.close();}
  }
}
for(const layout of ["compact","pretty"]){
  const source="@sheet S\r\n@header | A[bold] | B |\r\n[italic] | 2 | =A*3 |\r\n// preserve\r\n@header | Price | Total[tone:info] |\r\n| 4 | =Price*2 |";
  const ts=createEditorSession({source,sourceLayout:layout}),rs=host.open(source);
  try{
    for(const [command,run] of [
      [{type:"add-column",sheetIndex:0,afterColIndex:0},()=>rs.insertColumn(rs.revision,0,0,layout)],
      [{type:"set-sheet-columns",sheetIndex:0,mode:"fit"},()=>rs.setSheetLayout(rs.revision,0,"columns",true)],
      [{type:"set-sheet-rows",sheetIndex:0,mode:"ellipsis"},()=>rs.setSheetLayout(rs.revision,0,"rows",true)],
      [{type:"set-sheet-columns",sheetIndex:0,mode:"normal"},()=>rs.setSheetLayout(rs.revision,0,"columns",false)],
      [{type:"set-sheet-rows",sheetIndex:0,mode:"wrap"},()=>rs.setSheetLayout(rs.revision,0,"rows",false)]
    ]){
      const expected=ts.execute(command);
      assert.equal(expected.ok,true,expected.message);
      assert.equal(run(),true,JSON.stringify(command));
      assert.equal(rs.source(),expected.source,JSON.stringify(command));
      assert.deepEqual(rs.workbook(),JSON.parse(JSON.stringify(parse(expected.source))));
    }
    for(let i=0;i<5;i++){assert.equal(rs.undo(rs.revision),ts.undo("visual"));assert.equal(rs.source(),ts.getSnapshot().source);}
  }finally{rs.close();}
}
console.log("Scalar edits, structural edits with formulas and styles, sheet layout and saved-view parity passed.");
