import assert from "node:assert/strict";
import { readFileSync,writeFileSync,mkdtempSync,rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join,resolve } from "node:path";
import { tmpdir } from "node:os";
import { parse,render,validate } from "../../dist/core/src/index.js";
const dir=mkdtempSync(join(tmpdir(),"cello-rust-render-"));
const input=join(dir,"input.cel"),cli=resolve("packages/core-rust/target/release/cello-rust"),host=resolve("dist/cli/src/cli.js");
const run=(args,env=process.env)=>spawnSync(cli,args,{encoding:"utf8",env,maxBuffer:64*1024*1024});
const ok=r=>{assert.equal(r.status,0,r.stderr);return r.stdout;};
try{
  for(const source of [
    "@sheet S\n@header | A | B |\n| 2 | =1+2 |",
    "@sheet HTML\n| <script>alert(1)</script> | *bold* | _italic_ | ~~strike~~ |\n| # Heading | TRUE | 1.5 | &quot; |",
    "@sheet A [rows:ellipsis]\n| x | < |\n| ^ | ^ |\n@sheet B\n| 😀 | 0xff |",
    "@sheet S [csv]\nName,Value\nfoo,1"
  ]){
    writeFileSync(input,source);
    const expected=await render(parse(source),{format:"fragment",interactive:false,evaluate:false});
    const body=expected.slice(expected.indexOf('<div class="cello-workbook"')).trim();
    assert.equal(ok(run(["render-body",input])).trim(),body,source);
    assert.deepEqual(JSON.parse(ok(run(["validate-structure",input]))),await validate(source,{structuralOnly:true}));
  }
  writeFileSync(input,"@sheet S\n| 2 | =1/3 | =SUM(A1:A1) |");
  const env={...process.env,CELLO_HOST_CLI:host};
  const expected=spawnSync(process.execPath,[host,"evaluate",input],{encoding:"utf8"});
  assert.deepEqual(JSON.parse(ok(run(["evaluate",input],env))),JSON.parse(ok(expected)));
  assert.equal(run(["evaluate",input],{...process.env,CELLO_HOST_CLI:""}).status,1);
  assert.deepEqual(JSON.parse(ok(run(["validate",input],env))),await validate(readFileSync(input,"utf8")));
  const html=ok(run(["render",input,"--format","fragment"],env));
  assert(html.includes("cello-workbook"));
  writeFileSync(input,"@sheet S\n| 1 [bold] |");
  assert.equal(run(["render-body",input]).status,1);
}finally{rmSync(dir,{recursive:true,force:true});}
console.log("Native static workbook-body parity, escaping, merges and HyperFormula CLI delegation passed.");
