import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync, appendFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve, join } from "node:path";
import { parseDocument, formatSource } from "../../dist/core/src/index.js";
import { makeFormatter } from "./rust-wasm-host.mjs";

const document = resolve("packages/core-rust/target/release/cello-document");
const edit = resolve("packages/core-rust/target/release/cello-edit");
const host = await makeFormatter(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
const cases = [
  ["aliases-and-layout", "@tone notes [color:#334155][bg:#f8fafc]\n@width description [width:large]\n@height note [height:3]\n@sheet Roadmap [columns:fit][rows:wrap]\n@header | Status[width:xshort] | Description[width:description] |\n[wrap][height:note] | ok | Long content |"],
  ["alias-anonymous", "// comment\n@tone note [bold]\n\n| A | B |"],
  ["layout-overrides", "  @sheet\t Report [columns:fit][columns:normal][rows:wrap]  \r\n| A | B |\r\n"],
  ["unsupported-prefix", "@sheet Report\nA1 | bad | row |\n| ok | row |"],
  ["resilience-errors", readFileSync("tests/e2e/fixtures/resilience-errors.cel", "utf8")]
];
const passed = [];
function compare(name, source) {
  const result = spawnSync(document, ["parse"], { input: source, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
  assert.equal(result.status, 0, name + ": " + result.stderr);
  const expected = JSON.parse(JSON.stringify(parseDocument(source)));
  assert.deepEqual(JSON.parse(result.stdout), expected, name);
  assert.deepEqual(host.parseDocument(source), expected, name + " WASM");
  for (const layout of ["compact", "pretty"]) {
    const formatted = spawnSync(edit, ["format", layout], { input: source, encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
    assert.equal(formatted.status, 0, formatted.stderr);
    assert.equal(formatted.stdout, formatSource(source, { layout }), name + " " + layout);
  }
  passed.push(name);
}
for (const [name, source] of cases) compare(name, source);
const examples = [];
for (const name of readdirSync("docs/examples").filter((f) => f.endsWith(".cel"))) {
  const source = readFileSync(join("docs/examples", name), "utf8");
  const result = spawnSync(document, ["parse"], { input: source, encoding: "utf8" });
  if (result.status === 2) { examples.push({ name, unsupported: result.stderr.trim() }); continue; }
  compare("docs/" + name, source);
  examples.push({ name, passed: true });
}
writeFileSync("rust-experiment-results/native-grammar.json", JSON.stringify({ passed, examples }, null, 2));
const summary = `\n## Phase 6: native aliases, layout and syntax warnings\n\nExact native document, WASM and formatting parity: ${passed.length} targeted/example cases.\nPassed: ${passed.join(", ")}\n`;
console.log(summary);
appendFileSync("rust-experiment-results/summary.md", summary);
