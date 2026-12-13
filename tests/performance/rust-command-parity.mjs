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

for(const layout of ["compact","pretty"]){
  const source="@sheet S [rows:ellipsis]\r\n@header | A | B |\r\n| 2[italic] | =A*3 |\r\n// preserve\r\n[bold] | 4 | 5 |";
  const ts=createEditorSession({source,sourceLayout:layout}),rs=host.open(source);
  const a={sheetIndex:0,rowIndex:1,colIndex:0},b={sheetIndex:0,rowIndex:1,colIndex:1},d={sheetIndex:0,rowIndex:2,colIndex:0};
  const addresses=(...items)=>items.map(a=>({sheet:a.sheetIndex,row:a.rowIndex,col:a.colIndex}));
  const target=(scope,...addresses)=>({scope,addresses});
  const run=(targets,rowScope,op,key="",value="")=>rs.editModifiers(rs.revision,targets,rowScope,op,key,value,layout);
  try{
    const cases=[
      [{type:"toggle-modifier",target:target("cell",a,b),key:"bold"},()=>run(addresses(a,b),false,"toggle","bold")],
      [{type:"set-color",target:target("cell",a),key:"color",value:"red"},()=>run(addresses(a),false,"set","color","red")],
      [{type:"set-tone",target:target("row",a,d),value:"info"},()=>run(addresses(a,d),true,"set","tone","info")],
      [{type:"set-tone",target:target("row",a),value:"info"},()=>run(addresses(a),true,"set","tone","info")],
      [{type:"toggle-row-wrap",address:a},()=>run(addresses(a),true,"wrap","height")],
      [{type:"set-row-height",address:d,value:"3"},()=>run(addresses(d),true,"set","height","3")],
      [{type:"update-modifiers",target:target("cell",b),source:"[strike][tone:ok]"},()=>run(addresses(b),false,"replace","","[strike][tone:ok]")],
      [{type:"clear-range",range:{sheetIndex:0,startRow:1,endRow:1,startCol:0,endCol:1},includeModifiers:false},()=>run(addresses(a,b),false,"clear")]
    ];
    for(const [command,execute] of cases){
      const expected=ts.execute(command);
      assert.equal(expected.ok,true,expected.message);
      assert.equal(execute(),true,JSON.stringify(command));
      assert.equal(rs.source(),expected.source,JSON.stringify(command));
      assert.deepEqual(rs.workbook(),JSON.parse(JSON.stringify(parse(expected.source))));
    }
    const before=rs.source(),revision=rs.revision;
    assert.equal(run([...addresses(a),{sheet:0,row:99,col:0}],false,"toggle","bold"),false);
    assert.equal(rs.source(),before);assert.equal(rs.revision,revision);
    for(let i=0;i<cases.length;i++){assert.equal(rs.undo(rs.revision),ts.undo("visual"));assert.equal(rs.source(),ts.getSnapshot().source);}
  }finally{rs.close();}
}
console.log("Atomic cell and row modifier commands and style-preserving clear parity passed.");
