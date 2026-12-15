// One-time migration capture, to be removed with the TypeScript parser.
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { parseDocument, formatSource } from "../../dist/core/src/index.js";
import { createNativeWorkbook, createFormulaWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";
const hash = text => createHash("sha256").update(text).digest("hex");
const canonical = value => {
  if (Object.is(value,-0)) return "-0";
  if (Array.isArray(value)) return "["+value.map(canonical).join(",")+"]";
  if (value && typeof value==="object") return "{"+Object.keys(value).filter(k=>value[k]!==undefined).sort().map(k=>JSON.stringify(k)+":"+canonical(value[k])).join(",")+"}";
  return JSON.stringify(value);
};
const records = new Map();
function capture(name,source,options={},externalCase){
  const key=hash(source);
  const parsed=parseDocument(source,options);
  const document=canonical(parsed);
  const record={name,sourceHash:key,documentHash:hash(document),workbookHash:hash(canonical(parsed.workbook))};
  if(externalCase)record.externalCase=externalCase;
  if(source.length<=1200)record.source=source;
  // Human-readable explicit expected documents for small edge cases.
  if(document.length<=16000 && (name.startsWith("edges/") || externalCase || name.startsWith("views/") || name.startsWith("json/") || name.startsWith("grammar/")))record.expectedDocument=document;
  record.format={};
  if(!externalCase)for(const layout of ["compact","pretty"]){
    try{const formatted=formatSource(source,{layout});record.format[layout]={sha256:hash(formatted),...(formatted.length<=1200?{expected:formatted}:{})};}
    catch{record.format[layout]={rejected:true};}
  }
  records.set(externalCase?"external:"+externalCase:key,record);
}
for(const dir of ["tests/e2e/fixtures","docs/examples"]){
  for(const name of readdirSync(dir).filter(n=>n.endsWith(".cel")).sort()){
    if(["external-source.cel","multi-external-firstsheet.cel"].includes(name))continue;
    const source=readFileSync(dir+"/"+name,"utf8");
    // All non-authorized sources use the historical parser's recoverable diagnostics.
    capture(dir+"/"+name,source);
  }
}
for(const [file,prefix,variable] of [
  ["rust-native-grammar.mjs","grammar","cases"],
  ["rust-parser-edges.mjs","edges","sources"],
  ["rust-views.mjs","views","cases"],
  ["rust-json.mjs","json","cases"],
  ["rust-foreign.mjs","foreign","cases"]
]){
  const body=readFileSync("tests/performance/"+file,"utf8");
  const start=body.match(new RegExp("const "+variable+"\\s*=\\s*\\["));
  if(!start)throw Error("Missing cases: "+file);
  const offset=start.index+start[0].length-1;
  const end=body.indexOf("\n];",offset);
  if(end<0)throw Error("Missing case terminator: "+file);
  const cases=Function("readFileSync","return "+body.slice(offset,end+2))(readFileSync);
  for(const [index,item] of cases.entries()){
    const [name,source]=typeof item==="string"?[String(index),item]:item;
    capture(prefix+"/"+name,source);
  }
}
for(const [name,source] of [
  ["unicode-crlf","@sheet Report\r\n@header | Métrica | 😀 |\r\n| vacío | TRUE |\r\n"],
  ["quoted",'@sheet Report\n| "TRUE" | FALSE | 1.2e3 | 2026-01-02 |'],
  ["formula-generated",createFormulaWorkbook(750)],
  ["omitted-cells","@sheet Report\r\n@header | A | B | C |\r\n@defaults | 1 | 2 | 3 |\r\n| 😀 |\r\n| | |\r\n"],
  ["whitespace","  @sheet   Report  \r\n  @header | A | B |\r\n | x |    |  \r\n"],
  ["cli","@sheet S\r\n@header | A | B |\r\n| 😀 | 2 |\r\n// preserve\r\n| x | 3 |"],
  ["external-format","@sheet Data [csv]\r\n-> ./data.csv\r\n// preserve\r\n@sheet Report\r\n@header | A | B |\r\n| 2 | =A*3 |"],
  ["broken-json",'@sheet Data [json]\n[{"a":\n@sheet Good\n| 2 |'],
  ["invalid-native-import","@sheet Native\n-> bad.csv\n| 2 |\n@sheet Good\n| 4 |"],
  ["invalid-import-paths","@sheet Data [csv]\n-> https://example.invalid/data.csv\n-> workbook.cel\n-> wrong.json\n@sheet Good\n| 4 |"],
  ["import-after-body","@sheet Data [csv]\na,b\n1,2\n-> data.csv\n@sheet Good\n| 4 |"],
  ["projection","@sheet S\n@header | City | Count | Active |\n@view Madrid | @where *mad* | @where >=2 @sort desc | |\n| Madrid | 2 | TRUE |\n| MAD | 10 | FALSE |\n| Malmö | -1 | TRUE |\n| Madrid | 10 | FALSE |\n| | | |\n@header | City | Count | Active |\n| Madrid | 3 | TRUE |\n| Madrid | 3 | FALSE |"],
  ["projection-numbers","@sheet Numeric\n@header | Value | Name |\n| -0 | Zero |\n| 1e-7 | Small |\n| 1e21 | Large |\n| -1.25 | Negative |\n| 16 | Hex |\n| TRUE | Bool |\n| | Blank |\n@header | Value | Name |\n| 2 | Item 10 |\n| 10 | Item 2 |"]
])capture(name,source);
for(const [name,shape] of Object.entries({...PERFORMANCE_SCENARIOS,stress:{rows:6250,columns:16}})){
  capture("scale/"+name,createNativeWorkbook(shape));
}
const customSource='| 1 |\n@sheet Data [json]\n[{"id":1},{"id":2}]';
capture("custom-policy",customSource,{anonymousSheetName:"Custom",externalLimits:{maxRows:2}},"custom-policy");
function external(name,source,text,error){
  capture(name,source,{readExternalSource(){if(error)throw Error(error);return text;}},name);
}
for(const name of ["external-source","multi-external-firstsheet"]){
  const source=readFileSync("tests/e2e/fixtures/"+name+".cel","utf8");
  const path=source.match(/^-> (.+)$/m)[1].trim();
  external(name,source,readFileSync(path,"utf8"));
}
external("bad-external","@sheet Data [csv]\n-> data.csv\n@sheet Report\n| =1+1 |",'name,amount\n"Ana, Luis,12\nMadrid,5\n');
external("denied","@sheet Missing [csv]\n-> missing.csv\n@sheet Report\n| =1+1 |",undefined,"Permission denied");
const duplicate="@sheet Data [csv]\n-> data.csv\n-> second.csv\n@sheet Good\n| 4 |";
external("duplicate",duplicate,"amount\n2\n");
external("duplicate-denied",duplicate,undefined,"missing");
const limits="@sheet Data [csv]\n-> data.csv\n@sheet Good\n| 4 |";
external("external-column-limit",limits,"x\n"+"1,".repeat(1024)+"1\n");
external("external-row-limit",limits,"x\n"+"1\n".repeat(100000));
external("mixed-external","@sheet Data [csv]\n-> data.csv\n4,5\n@sheet Good\n| 7 |","a,b\n1,2");
external("broken-external-json","@sheet Data [json]\n-> data.json\n@sheet Good\n| 2 |",'[{"a":');
external("external-json","@sheet Data [json]\n-> data.json\n@sheet Native\n| 1 |",'[{"id":"a","total":2},{"id":"b","total":null}]');
const result={referenceCommit:"b342a34142bb8d430309d1c17e5abb358f8e06af",records:Object.fromEntries([...records].sort(([a],[b])=>a.localeCompare(b)))};
writeFileSync("reference-capture/goldens.json",JSON.stringify(result,null,2)+"\n");
// Emit deterministic compact records for direct transfer from the CI log.
for(const [key,record] of Object.entries(result.records)){
  const line=JSON.stringify([key,record]);
  for(let offset=0;offset<line.length;offset+=4000)console.log("CELLO_GOLDEN "+key+" "+offset+" "+JSON.stringify(line.slice(offset,offset+4000)));
}
console.log("CELLO_GOLDEN_COUNT "+records.size);
