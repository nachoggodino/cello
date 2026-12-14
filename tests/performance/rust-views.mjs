import assert from "node:assert/strict";
import { readFileSync, appendFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { parseDocument, formatSource } from "../../dist/core/src/index.js";
import { makeFormatter } from "./rust-wasm-host.mjs";
const host = await makeFormatter(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core_experiment.wasm"));
const cases = [
  ["views", "@sheet Sales\n@header | City | Amount |\n@view Madrid sales | @where *mad* | @where >100 @sort desc | |\n@view Small orders [default] | | @where <50 | |\n| Madrid | 150 |"],
  ["quoted", '@sheet Sales\r\n@view Literals | @whereq "a|b @sort" @sort asc | @whereq "C:\\\\legacy" |\r\n| A | B |'],
  ["unicode", '@sheet Sales\n  @view Métricas [default] | @whereq "😀|é" | @sort desc |\n| 1 | 2 |'],
  ["numeric-radix-and-escapes", '@sheet S\n@view Radix | @where >0x10 | @whereq "\\uD83D\\uDE00|\\t" @sort asc |\n| 32 | 😀 |'],
  ["contextual-sigma", "@sheet S\n@view Greek | @where =ΟΣ |\n| ΟΣ |"],
  ["implicit", "@view Recent | @where =a | @sort asc |\n| a | 1 |"],
  ["unterminated-row", "@sheet Sales\n@view Recent | @where =a | @sort asc\n| a | 1 |"],
  ["duplicate-view", "@sheet S\n@view A [default] | @sort asc |\n@view a | @where =x |\n@view B [default] | @sort desc |\n| x | 1 |"],
  ["malformed-rules", '@sheet S\n@view A [unknown] | @where | @sort bad | bad rule | @sort asc @sort desc | @sort asc | @where > @where =x |\n| x | 1 |'],
  ["bad-quoted", '@sheet S\n@view A | @whereq "\\q" | @whereq "a|b" junk | @whereq broken |\n| x | 1 |'],
  ["bad-name", "@sheet S\n@view\n@view [default] | @sort asc |\n@view NoRules\n| x | 1 |"]
];
for (const [name, source] of cases) {
  const expected = JSON.parse(JSON.stringify(parseDocument(source)));
  const native = spawnSync("packages/core-rust/target/release/cello-document", ["parse"], { input: source, encoding: "utf8" });
  assert.equal(native.status, 0, name + native.stderr);
  assert.deepEqual(JSON.parse(native.stdout), expected, name);
  assert.deepEqual(host.parseDocument(source), expected, name + " WASM");
  for (const layout of ["compact","pretty"]) {
    const result = spawnSync("packages/core-rust/target/release/cello-edit", ["format",layout], { input: source, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, formatSource(source, {layout}), name);
  }
}
writeFileSync("rust-experiment-results/views.json",JSON.stringify({passed:cases.map(([name])=>name)},null,2));
const summary = "\n## Phase 8: saved views\n\nNative AST, source map, WASM and formatting parity: " + cases.length + " saved-view cases.\n";
console.log(summary); appendFileSync("rust-experiment-results/summary.md",summary);
