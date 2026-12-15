import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { assertDocument, assertWorkbook, assertFormat, expectedDocument } from "./semantic-goldens.mjs";
import { makeFormatter } from "./rust-wasm-host.mjs";
const host = await makeFormatter(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm"));
const sources = [
  "@sheet Métricas\n| 1 |\n@sheet 東京\n| 2 |",
  "@tone Ágil [bold]\n@sheet S\n| x[tone:Ágil] |",
  "@sheet S\n| 0xff | 0XFF | 0b101 | 0O77 | 0x | 0b2 |",
  "@sheet S\n| 0x20000000000001 | 0x20000000000003 | 0x" + "f".repeat(300) + " |",
  "@sheet S\n@header nonsense\n@defaults\n| x |",
  "@sheet S\n| 1 |\n@header invalid\n@defaults invalid",
  "@header invalid\n@sheet S\n| 1 |",
  "@sheet Café\n|1|\n@sheet Café\n|2|",
  "@tone Café [bold]\n@tone Café [italic]\n@sheet S\n|1|",
  "@sheet Z\n|1|\n@sheet Café\n|2|\n@sheet Z\n|3|\n@sheet Café\n|4|\n@tone X [bold]\n@width X [fit]\n@tone X [italic]",
  "|1|\n@sheet Sheet1\n|2|",
  "@sheet Métricas [unknown][columns:invalid][rows:bad]\n| 1 | 2 |",
  "@sheet S [columns:fit][unknown][rows:wrap]\n| 1 |",
  "@sheet [bold]\n@tone Missing\n@width [fit]\n@height Note [height:3]\n| 1 |",
  "@sheet First\n|1|\n@sheet [italic]\n@tone [bold]\n|2|\n@sheet Last\n|3|",
  "@sheet S [csv][tsv]\nname,value\nMadrid,1",
  "@sheet Café [csv]\na,b\n1,2\n@sheet Café [csv]\na,b\n3,4",
  "@sheet Café\n|1|\n@sheet Café [csv]\na,b\n3,4",
  "@sheet S [csv:custom]\nname,value\nMadrid,1",
  "@sheet S [é]\nnameévalue\nMadridé1",
  "@sheet S [;:ignored:noheader]\nMadrid;1",
  "@sheet Sheet | with pipe\n| 1 |",
  "@sheet [unfinished\n| 1 |\n@sheet Good\n| 2 |",
  "@sheet Name [unfinished\n| 1 |\n@sheet Good\n| 2 |",
  "@sheet S\n->\n| 1 |",
  "@sheet S\n| 1 | 2",
  "@sheet S\n| 😀 | 2 | 3\n|\n||",
  "@sheet S\n@header | A | B\n@defaults | 7 | 8\n|",
  "@sheet S\n@header Foo | B |\n| 2 | =1[height:2] |",
  "@sheet S\n@header| A | B |\n| =A1[fit] | =B1[normal] |",
  "@sheet S\n@header | A | B |\n@defaults | =1[width:3ch] | |\n| | =2[height:3][italic] |"
];
for (const source of sources) {
  const result = spawnSync("packages/core-rust/target/release/cello-document", ["parse"], { input: source, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assertDocument(source, JSON.parse(result.stdout));
  assertDocument(source, host.parseDocument(source));
}
console.log("Unicode identity, radix inference, declaration recovery and sheet-format selection passed.");

assert.throws(() => host.formatSource("@sheet S\n| 1 | 2", "compact"));
console.log("Incomplete rows and wrong-scope formula modifiers recover without losing source.");

const customPolicy = { anonymousSheetName: "Custom", externalLimits: { maxRows: 2 } };
const customSource = '| 1 |\n@sheet Data [json]\n[{"id":1},{"id":2}]';
assertDocument(customSource, host.parseDocument(customSource, [], customPolicy), "custom-policy");
const custom = host.open("| 1 |", true, [], customPolicy);
try {
  assert.equal(custom.summary().sheets[0].name, "Custom");
  assert.equal(custom.edit(0, 0, 0, 0, "2"), true);
  assert.equal(custom.summary().sheets[0].name, "Custom");
  assert.equal(custom.replace(1, "| 3 |"), true);
  assert.equal(custom.summary().sheets[0].name, "Custom");
  assert.equal(custom.appendSheet(2), true);
  assert.equal(custom.summary().sheets[0].name, "Custom");
  assert.match(custom.source(), /@sheet Custom/);
} finally {
  custom.close();
}
const limited = host.open("@sheet Data [csv]\n-> data.csv\n@sheet Local\n| 4 |", false, [{ path: "data.csv", resolvedPath: "/workspace/data.csv", text: "a,b\n1,2" }], {
  externalLimits: { maxCells: 3 }
});
try {
  assert.equal(limited.summary().diagnostics[0].code, "external-source-error");
  assert.equal(limited.workbook().sheets[0].rows.length, 0);
  assert.equal(limited.workbook().sheets[1].rows[0].cells[0].value, 4);
} finally {
  limited.close();
}
