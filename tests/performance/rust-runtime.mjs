import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createNativeWorkbook, createFormulaWorkbook } from "./fixtures.mjs";

const args = process.argv.slice(2);
if (args[0] === "--worker") {
  const mode = args[1], rows = Number(args[2]);
  const source = createNativeWorkbook({rows, columns: 16});
  const reference = await import("../../dist/core/src/index.js");
  const {createEditorSession} = await import("../../dist/editor-core/src/index.js");
  const runtime = mode === "rust"
    ? await (await import("../../dist/core/src/runtime.js")).createCelloRuntime(readFileSync("dist/core/src/cello-core.wasm"))
    : reference;
  const {session, dispose} = mode === "rust"
    ? (await (await import("../../dist/editor-core/src/public.js")).createEditorRuntime(readFileSync("dist/core/src/cello-core.wasm"))).createEditorSession({source})
    : {session: createEditorSession({source}), dispose(){}};
  const metrics = {};
  const checksum = createHash("sha256");
  async function measure(name, op, count = 5) {
    await op();
    const samples = [];
    const cpu = process.cpuUsage();
    for(let i=0;i<count;i++){
      const start = performance.now();
      const value = await op();
      samples.push(performance.now()-start);
      checksum.update(String(value));
    }
    const usage = process.cpuUsage(cpu);
    samples.sort((a,b)=>a-b);
    metrics[name] = {medianMs:samples[Math.floor(samples.length/2)],cpuMs:(usage.user+usage.system)/1000/count};
  }
  try {
    await measure("document",()=>runtime.parseDocument(source).workbook.sheets[0].rows.length);
    let flip=false;
    await measure("typing",()=>{
      flip=!flip;
      const result=session.setSource(source+"\n// "+(flip?"a":"b"),{history:"merge",historyGroup:"typing"});
      assert.equal(result.ok,true);
      return result.snapshot.source;
    });
    await measure("edit",()=>{
      flip=!flip;
      const result=session.execute({type:"update-cell",address:{sheetIndex:0,rowIndex:1,colIndex:0},source:flip?"999":"998",mode:"content"});
      assert.equal(result.ok,true,result.message);
      return result.source;
    });
    await measure("format",()=>{
      flip=!flip;
      const result=session.format(flip?"pretty":"compact");
      assert.equal(result.ok,true,result.message);
      return result.source;
    });
    await measure("render",()=>runtime.render(source,{nonce:"benchmark",interactive:false,evaluate:false}),3);
    await measure("formulas",()=>runtime.render(createFormulaWorkbook(Math.min(rows,250)),{nonce:"benchmark",interactive:false}),3);
    console.log(JSON.stringify({mode,rows,metrics,peakRssMiB:process.resourceUsage().maxRSS/1024,checksum:checksum.digest("hex")}));
  }finally{dispose();}
}else{
  const results=[];
  for(const rows of [250,1500,6250]){
    const runs=["typescript","rust"].map(mode=>{
      const r=spawnSync(process.execPath,[fileURLToPath(import.meta.url),"--worker",mode,String(rows)],{encoding:"utf8",maxBuffer:4*1024*1024});
      assert.equal(r.status,0,r.stderr);
      return JSON.parse(r.stdout);
    });
    assert.equal(runs[0].checksum,runs[1].checksum,"actual public runtime results differ");
    results.push({cells:rows*16,typescript:runs[0],rust:runs[1]});
  }
  writeFileSync("rust-experiment-results/runtime-cutover.json",JSON.stringify(results,null,2));
  const lines=["","## Published runtime, full session and HTML workload","","| Cells | Operation | TS median ms | Rust/WASM median ms | TS CPU ms | Rust CPU ms |","| ---: | --- | ---: | ---: | ---: | ---: |"];
  for(const r of results)for(const [name,ts] of Object.entries(r.typescript.metrics)){
    const rust=r.rust.metrics[name];
    lines.push("| "+[r.cells,name,ts.medianMs.toFixed(3),rust.medianMs.toFixed(3),ts.cpuMs.toFixed(3),rust.cpuMs.toFixed(3)].join(" | ")+" |");
  }
  lines.push("","Whole-process peak RSS across the same measured workload (includes initialization, JS, WASM and HyperFormula):","","| Cells | TS MiB | Rust/WASM MiB |","| ---: | ---: | ---: |");
  for(const r of results)lines.push("| "+[r.cells,r.typescript.peakRssMiB.toFixed(1),r.rust.peakRssMiB.toFixed(1)].join(" | ")+" |");
  const summary=lines.join("\n")+"\n";
  console.log(summary);appendFileSync("rust-experiment-results/summary.md",summary);
}
