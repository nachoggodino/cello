import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { createCelloRuntime } from "../../dist/core/src/runtime.js";
const { parse, render, validate, evaluate } = await createCelloRuntime(readFileSync("dist/core/src/cello-core.wasm"));
import { build } from "esbuild";
import { pathToFileURL } from "node:url";
import { makeRetainedHost } from "./rust-retained-host.mjs";
const wasm = await makeRetainedHost(readFileSync("packages/core-rust/target/wasm32-unknown-unknown/release/cello_core.wasm"));
const dir = mkdtempSync(resolve(".rust-render-"));
const input = join(dir, "input.cel"),
  cli = resolve("packages/core-rust/target/release/cello-rust"),
  host = resolve("dist/cli/src/cli.js");
const run = (args, env = process.env) => spawnSync(cli, args, { encoding: "utf8", env, maxBuffer: 64 * 1024 * 1024 });
const ok = (r) => {
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
try {
  // Discovery precedes any host I/O, and external snapshots use the same
  // calculation/renderer path while protecting imported cells and capabilities.
  const sourceExternal = "@sheet Sales [csv]\n-> ./sales.csv\n@sheet Summary\n| =SUM(Sales!amount[*]) |";
  const inputs = [{ path: "./sales.csv", resolvedPath: "/workspace/sales.csv", text: "amount\n2\n3\n" }];
  assert.deepEqual(wasm.externalRequests(sourceExternal), ["./sales.csv"]);
  assert.deepEqual(wasm.externalRequests("@sheet S\n-> ./sales.csv"), []);
  assert.deepEqual(wasm.externalRequests("@sheet S [csv]\n-> https://example.com/data.csv"), []);
  assert.deepEqual(wasm.externalRequests("@sheet S [json]\n[]\n-> ./data.json"), []);
  assert.deepEqual(wasm.externalRequests("@sheet S [csv]\n-> ./sales.csv\n-> ./other.csv"), ["./sales.csv"]);
  const external = wasm.open(sourceExternal, false, inputs);
  try {
    assert.deepEqual(external.snapshot(), wasm.parseDocument(sourceExternal, inputs));
    assert.equal(external.summary().hasExternalSources, true);
    assert.deepEqual(external.calculation().translated, { "1:1:1": "=SUM(Sales!A2:A3)" });
    // Removing a declaration retains only the original authorized snapshot.
    const removed = wasm.open(sourceExternal, false, inputs);
    try {
      assert.equal(removed.replace(0, "@sheet X\n|1|"), true);
      assert.equal(removed.snapshot().dependencies.length, 0);
      assert.equal(removed.replace(1, sourceExternal), true);
      assert.deepEqual(removed.snapshot(), external.snapshot());
      assert.equal(removed.replace(2, sourceExternal.replace("sales.csv", "other.csv")), false);
      assert.equal(removed.revision, 2);
    } finally {
      removed.close();
    }
    assert.equal(external.edit(0, 0, 1, 0, "9"), false);
    assert.equal(external.revision, 0);
    const imported = external.snapshot().workbook.sheets[0];
    assert.equal(external.appendSheet(0), true);
    assert.equal(external.revision, 1);
    assert.deepEqual(external.snapshot().workbook.sheets[0], imported);
    assert.equal(external.snapshot().workbook.sheets.length, 3);
    assert.equal(external.edit(1, 0, 1, 0, "9"), false);
    assert.equal(external.setComputed(1, [{ sheet: 1, row: 0, col: 0, value: 5 }]), true);
    assert(external.renderBody(true).includes(">5<"));
  } finally {
    external.close();
  }
  const renderer = join(dir, "shell.mjs");
  await build({ entryPoints: ["packages/core/src/renderer/shell.ts"], bundle: true, format: "esm", platform: "node", packages: "external", outfile: renderer });
  const { wrapWorkbookHtml } = await import(pathToFileURL(renderer).href);
  for (const source of [
    "@sheet S\n@header | A | B |\n| 2 | =1+2 |",
    "@sheet HTML\n| <script>alert(1)</script> | *bold* | _italic_ | ~~strike~~ |\n| # Heading | TRUE | 1.5 | &quot; |",
    "@sheet A [rows:ellipsis]\n| x | < |\n| ^ | ^ |\n@sheet B\n| 😀 | 0xff |",
    "@sheet Styled\n@header | A[bold] | B[tone:info] |\n[ellipsis][italic]| x[strike] | =1/3[tone:ok] |\n| TRUE | < |",
    "@sheet S [csv]\nName,Value\nfoo,1",
    "@sheet Styled [rows:ellipsis]\n@header | A[width:large] | B[€][2d] | C[width:120px] |\n[height:2][bg:#aAbBcc] | red[color:RED] | 1.005 | 0.125[%][1d] |\n[wrap][height:30px] | <script>[bg:url(x)] | =1/3 | 2.5[0d] |",
    "@tone alert [bg:#ffedd5][color:red][bold]\n@width name [width:24ch]\n@height tall [height:3]\n@sheet S [columns:fit]\n@header | Name[width:name] | Amount[€][2d] | Flag |\n[ellipsis][height:tall] | *hello*[tone:alert] | 2.675 | TRUE |\n| two | =1/3 | < |\n@view High | | @where >2 |",
    "@sheet Rounding\n| 2.5[0d] | -2.5[0d] | -0.001[2d] | -0[2d] | 1e-300[5d] | 1e21[2d] |"
  ]) {
    writeFileSync(input, source);
    const expected = await render(source, { format: "fragment", interactive: false, evaluate: false });
    const body = expected.slice(expected.indexOf('<div class="cello-workbook"')).trim();
    assert.equal(ok(run(["render-body", input])).trim(), body, source);
    assert.deepEqual(JSON.parse(ok(run(["validate-structure", input]))), await validate(source, { structuralOnly: true }));
    const session = wasm.open(source);
    try {
      assert.equal(session.renderBody(), body);
      assert.throws(() => session.renderBody(true));
      const evaluated = await evaluate(source);
      const values = evaluated.sheets.flatMap((s, sheet) =>
        s.rows.flatMap((r, row) => r.cells.flatMap((c, col) => (c.kind === "formula" ? [{ sheet, row, col, value: c.computed }] : [])))
      );
      assert.equal(session.setComputed(0, values), true);
      const html = await render(source, { format: "fragment", interactive: false });
      assert.equal(session.renderBody(true), html.slice(html.indexOf('<div class="cello-workbook"')).trim());
      for (const [mode, embed] of [
        ["hosted", false],
        ["standalone", true]
      ]) {
        const body = session.renderBody(true, mode);
        const options = { format: "fragment", interactive: true, nonce: "parity" };
        const actual = await wrapWorkbookHtml(body, options, embed);
        assert(body.includes('class="cello-workbook"'));
        assert(actual.includes(body));
        if (embed) assert.equal(actual, await render(source, options), source + " " + mode);
        else assert(!actual.includes("<script"), "Hosted shell must not embed executable controls.");
      }
    } finally {
      session.close();
    }
  }
  writeFileSync(input, "@sheet S\n| 2 | =1/3 | =SUM(A1:A1) |");
  const env = { ...process.env, CELLO_HOST_CLI: host };
  const expected = spawnSync(process.execPath, [host, "evaluate", input], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(ok(expected)), await evaluate(readFileSync(input, "utf8")));
  assert.deepEqual(JSON.parse(ok(run(["evaluate", input], env))), JSON.parse(ok(expected)));
  assert.equal(run(["evaluate", input], { ...process.env, CELLO_HOST_CLI: "" }).status, 1);
  assert.deepEqual(JSON.parse(ok(run(["validate", input], env))), await validate(readFileSync(input, "utf8")));
  const html = ok(run(["render", input, "--format", "fragment"], env));
  assert(html.includes("cello-workbook"));
  const referenceHtml = await render(readFileSync(input, "utf8"), { format: "fragment" });
  const normalizeNonce = (s) => s.replace(/nonce="[0-9a-f]{32}"/g, 'nonce="normalized"');
  assert.equal(normalizeNonce(html), normalizeNonce(referenceHtml));
  // Only compact translated formula input crosses the native process boundary.
  const spy = join(dir, "host-spy.mjs"),
    capture = join(dir, "host-capture.json");
  writeFileSync(
    spy,
    `import {readFileSync,writeFileSync} from "node:fs";const calculation=JSON.parse(readFileSync(0,"utf8"));writeFileSync(process.env.CELLO_CAPTURE,JSON.stringify({args:process.argv.slice(2),calculation}));console.log(JSON.stringify({computed:[],diagnostics:[]}));`
  );
  assert.deepEqual(JSON.parse(ok(run(["evaluate", input], { ...process.env, CELLO_HOST_CLI: spy, CELLO_CAPTURE: capture }))), parse(readFileSync(input, "utf8")));
  const observed = JSON.parse(readFileSync(capture, "utf8"));
  assert.deepEqual(observed.args, ["--internal-rust-calculation"]);
  const probe = wasm.open(readFileSync(input, "utf8"));
  try {
    assert.deepEqual(observed.calculation, probe.calculation());
  } finally {
    probe.close();
  }
  assert.equal("aliases" in observed.calculation, false);
  assert.equal("raw" in observed.calculation.sheets[0].rows[0].cells[0], false);
  // Non-formula evaluation and validation are completely native.
  writeFileSync(input, "@sheet Literal\n| TRUE | 42 |");
  const noHost = { ...process.env, CELLO_HOST_CLI: "" };
  assert.deepEqual(JSON.parse(ok(run(["evaluate", input], noHost))), await evaluate(readFileSync(input, "utf8")));
  assert.deepEqual(JSON.parse(ok(run(["validate", input], noHost))), await validate(readFileSync(input, "utf8")));
  // Errors and named references are produced by the same HyperFormula host.
  for (const source of [
    "@sheet S\n@header | Price | Qty | Total |\n| 2 | 3 | =Price*Qty |\n| 4 | 5 | =SUM(Total) |",
    "@sheet S\n| =1/0 | =MISSING() | =1+ |",
    "@sheet Café\n|1|\n@sheet Café\n|2|"
  ]) {
    writeFileSync(input, source);
    assert.deepEqual(JSON.parse(ok(run(["evaluate", input], env))), await evaluate(source));
    const validation = run(["validate", input], env),
      expectedValidation = await validate(source);
    const npmRun = (command, ...args) => spawnSync(process.execPath, [host, command, input, ...args], { encoding: "utf8" });
    assert.deepEqual(JSON.parse(ok(npmRun("evaluate"))), await evaluate(source));
    const npmValidation = npmRun("validate");
    assert.equal(npmValidation.status, expectedValidation.valid ? 0 : 1, npmValidation.stderr);
    assert.deepEqual(JSON.parse(npmValidation.stdout), expectedValidation);
    assert.deepEqual(JSON.parse(ok(npmRun("parse"))), parse(source));
    assert.equal(validation.status, expectedValidation.valid ? 0 : 1, validation.stderr);
    assert.deepEqual(JSON.parse(validation.stdout), expectedValidation);
  }
  writeFileSync(input, "@sheet S\n| =1+2 |");
  const notEvaluated = ok(run(["render", input, "--no-eval", "--format", "fragment"], env));
  assert(notEvaluated.includes("=1+2"));
  const renderedFile = join(dir, "rendered.html");
  ok(run(["render", input, "-o", renderedFile], env));
  assert(readFileSync(renderedFile, "utf8").includes("cello-workbook"));
  writeFileSync(input, "@sheet S\n| 1 [bg:red] |");
  assert(ok(run(["render-body", input])).includes("background:red"));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log("Native CLI/WASM workbook-body consistency, shell modes and compact calculation-only HyperFormula boundary passed.");
