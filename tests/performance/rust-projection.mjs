import assert from "node:assert/strict";
import { readFileSync,writeFileSync,appendFileSync } from "node:fs";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import { parseDocument } from "../../dist/core/src/index.js";
import { createNativeWorkbook,PERFORMANCE_SCENARIOS } from "./fixtures.mjs";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const nodeBundle=await build({entryPoints:["packages/core/src/shared/table-view-engine.ts"],bundle:true,format:"esm",platform:"node",write:false});
const {projectTableView,viewCell}=await import("data:text/javascript;base64,"+Buffer.from(nodeBundle.outputFiles[0].text).toString("base64"));
const bytes=readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm");
const host=await makeRetainedHost(bytes);
function rows(doc,sheet=0){
  return doc.workbook.sheets[sheet].rows.map((r,rowIndex)=>({rowIndex,header:r.kind==="header",cells:r.cells.map(c=>viewCell(c.value,typeof c.value==="string"?c.value:""))}));
}
const source="@sheet S\n@header | City | Count | Active |\n@view Madrid | @where *mad* | @where >=2 @sort desc | |\n| Madrid | 2 | TRUE |\n| MAD | 10 | FALSE |\n| Malmö | -1 | TRUE |\n| Madrid | 10 | FALSE |\n| | | |\n@header | City | Count | Active |\n| Madrid | 3 | TRUE |\n| Madrid | 3 | FALSE |";
const document=parseDocument(source);
const expectedRows=rows(document);
const session=host.open(source);
try{
  const saved=document.workbook.sheets[0].views[0].columns;
  assert.deepEqual(session.projectSaved(0,0),projectTableView(expectedRows,saved));
  for(const rules of [[{filter:"mad"}],[{filter:"=Madrid"}],[{filter:"*MAD*"}],[{filter:"is:blank"}],[{filter:"is:notblank"},{sort:"asc"}],[{}, {filter:">=2",sort:"desc"}],[{},{},{sort:"asc"}],[{}, {sort:"desc"}],[]]){
    assert.deepEqual(session.project(0,rules),projectTableView(expectedRows,rules),JSON.stringify(rules));
  }
  assert.throws(()=>session.project(0,[{sort:"asc"}]));
  for(const filter of [">0x10",">0b1",">0o2",">not-a-number",">"]){
    const rules=[{}, {filter}];
    assert.deepEqual(session.project(0,rules),projectTableView(expectedRows,rules));
  }
  assert.equal(session.revision,0);
}finally{session.close();}
// The HTML module must match the retained projection for numeric conversion,
// mixed scalar ordering, section boundaries and malformed filters.
const standaloneBundle=await build({entryPoints:["packages/core/src/renderer/native-view.ts"],bundle:true,format:"esm",platform:"node",write:false});
const {createNativeViewEngine}=await import("data:text/javascript;base64,"+Buffer.from(standaloneBundle.outputFiles[0].text).toString("base64"));
const {TABLE_VIEW_ENGINE_WASM}=await import("../../packages/core/src/renderer/table-view-engine.generated.js");
const standalone=await createNativeViewEngine(TABLE_VIEW_ENGINE_WASM);
const numbers="@sheet Numeric\n@header | Value | Name |\n| -0 | Zero |\n| 1e-7 | Small |\n| 1e21 | Large |\n| -1.25 | Negative |\n| 16 | Hex |\n| TRUE | Bool |\n| | Blank |\n@header | Value | Name |\n| 2 | Item 10 |\n| 10 | Item 2 |";
const numberRows=rows(parseDocument(numbers));
const retainedNumbers=host.open(numbers);
try{
  for(const rules of [[{filter:"=0"}],[{filter:"1e-7"}],[{filter:"1e+21"}],[{filter:">=0x10"}],[{filter:">=0b10"}],[{filter:">=0o10"}],[{filter:">=not-a-number"}],[{filter:"is:blank"}],[{filter:"is:notblank",sort:"desc"}],[{}, {sort:"asc"}],[{sort:"asc"}],[]]){
    const expected=projectTableView(numberRows,rules);
    assert.deepEqual(standalone.project(numberRows,rules),expected,JSON.stringify(rules));
    assert.deepEqual(retainedNumbers.projectCollated(0,rules),expected,JSON.stringify(rules));
  }
  for(const filter of [">0x10",">0b1",">0o2",">1e-7",">",">abc",">Infinity","=0","*a*","is:blank"]){
    assert.equal(standalone.filterValid(filter),host.filterValid(filter),filter);
  }
}finally{retainedNumbers.close();}
const formula=host.open("@sheet S\n| =1+1 |");
try{assert.throws(()=>formula.project(0,[{sort:"asc"}]));}finally{formula.close();}
// Same text preparation is used for filters and host collation keys,
// including HyperFormula results and literal inline markup.
const styled=host.open("@sheet S\n@header | Text |\n| *Madrid* |\n| =A2 |\n| # Zürich |\n| _Berlin_ |\n| ~~Oslo~~ |");
try{
  assert.throws(()=>styled.projectCollated(0,[{filter:"=Madrid"}]));
  assert.equal(styled.setComputed(0,[{sheet:0,row:2,col:0,value:"*Madrid*"}]),true);
  assert.deepEqual(styled.projectCollated(0,[{filter:"=Madrid"}],true),{visibleRowIndices:[0,1,2],hiddenRowCount:3});
  const rules=[{sort:"asc"}];
  const expected=projectTableView(["Text","Madrid","Madrid","Zürich","Berlin","Oslo"].map((value,rowIndex)=>({rowIndex,header:rowIndex===0,cells:[viewCell(value,value)]})),rules);
  assert.deepEqual(styled.projectCollated(0,rules,true),expected);
  assert.deepEqual(styled.projectCollated(0,rules,true),expected);
  assert.equal(styled.setComputed(0,[{sheet:0,row:2,col:0,value:"Aachen"}]),true);
  assert.deepEqual(styled.projectCollated(0,rules,true),{visibleRowIndices:[0,2,4,1,5,3],hiddenRowCount:0});
}finally{styled.close();}
const bundled=await build({stdin:{contents:'export {parseDocument} from "./packages/core/src/parser/parse.ts"; export {projectTableView,viewCell} from "./packages/core/src/shared/table-view-engine.ts";',resolveDir:process.cwd()},bundle:true,format:"iife",globalName:"CelloProjection",platform:"browser",write:false,minify:true});
const browser=await chromium.launch({headless:true});
let results;
try{
  const page=await browser.newPage();
  await page.addScriptTag({content:bundled.outputFiles[0].text});
  const hostBundle=await build({entryPoints:["packages/core/src/wasm/host.ts"],bundle:true,format:"iife",globalName:"CelloWasmHost",platform:"browser",write:false,minify:true});
  await page.addScriptTag({content:hostBundle.outputFiles[0].text});
  const fixtures=Object.entries({...PERFORMANCE_SCENARIOS,stress:{rows:6250,columns:16}}).map(([name,shape])=>({name,cells:shape.rows*shape.columns,source:createNativeWorkbook(shape)}));
  results=await page.evaluate(async({bytes,fixtures})=>{
    const host=await CelloWasmHost.createWasmHost(new Uint8Array(bytes));
    const measure=fn=>{for(let i=0;i<5;i++)fn();const t=[];for(let i=0;i<30;i++){const start=performance.now();fn();t.push(performance.now()-start);}t.sort((a,b)=>a-b);return {p50:t[14],p95:t[28]};};
    return fixtures.map(({name,cells,source})=>{
      const doc=CelloProjection.parseDocument(source);
      const rows=doc.workbook.sheets[0].rows.map((r,rowIndex)=>({rowIndex,header:r.kind==="header",cells:r.cells.map(c=>CelloProjection.viewCell(c.value,typeof c.value==="string"?c.value:""))}));
      const rules=[{filter:">=0",sort:"desc"}];
      const session=host.open(source);
      try{
        const expected=CelloProjection.projectTableView(rows,rules);
        const actual=session.project(0,rules);
        if(JSON.stringify(actual)!==JSON.stringify(expected))throw new Error("projection mismatch "+name);
        return {name,cells,visible:actual.visibleRowIndices.length,ts:measure(()=>CelloProjection.projectTableView(rows,rules)),rust:measure(()=>session.project(0,rules))};
      }finally{session.close();}
    });
  },{bytes:[...bytes],fixtures});
}finally{await browser.close();}
writeFileSync("rust-experiment-results/projection.json",JSON.stringify(results,null,2));
const lines=["","## Phase 12: retained scalar view projection in Chromium","","| Cells | Visible rows | TS p50 ms | WASM p50 ms |","| ---: | ---: | ---: | ---: |"];
for(const r of results)lines.push(`| ${r.cells} | ${r.visible} | ${r.ts.p50.toFixed(3)} | ${r.rust.p50.toFixed(3)} |`);
const summary=lines.join("\n")+"\n";console.log(summary);appendFileSync("rust-experiment-results/summary.md",summary);
