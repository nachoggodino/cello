import assert from "node:assert/strict";
import { readFileSync, writeFileSync, appendFileSync, mkdtempSync, rmSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { assertDocument, assertFormat } from "./semantic-goldens.mjs";
import { createNativeWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";
const dir = mkdtempSync(join(tmpdir(), "cello-cli-rust-"));
const rs = resolve("packages/core-rust/target/release/cello-rust");
const ts = resolve("dist/cli/src/cli.js");
const run = (bin, args) => spawnSync(bin, args, { encoding: "utf8", maxBuffer: 128 * 1024 * 1024 });
const ok = (r) => {
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const results = [];
try {
  assert.equal(ok(run(rs, ["version"])), ok(run(process.execPath, [ts, "version"])));
  const input = join(dir, "input.cel"),
    output = join(dir, "output.cel");
  const source = "@sheet S\r\n@header | A | B |\r\n| 😀 | 2 |\r\n// preserve\r\n| x | 3 |";
  writeFileSync(input, source);
  assert.deepEqual(JSON.parse(ok(run(rs, ["parse", input]))), JSON.parse(ok(run(process.execPath, [ts, "parse", input]))));
  assertDocument(source, JSON.parse(ok(run(rs, ["document", input]))));
  assert.equal(run(rs, ["format", input, "--check"]).status, 1);
  assert.equal(run(rs, ["format", input]).status, 1);
  assert.equal(run(rs, ["format", input, "-o", input]).status, 1);
  assert.equal(readFileSync(input, "utf8"), source);
  ok(run(rs, ["format", input, "-o", output]));
  assertFormat(source, "pretty", readFileSync(output, "utf8"));
  assert.equal(run(rs, ["format", output, "--check"]).status, 0);
  assert.equal(run(rs, ["format", input, "-o", output]).status, 1);
  assert.equal(run(rs, ["format", input, "--check", "-o", join(dir, "bad.cel")]).status, 1);
  assert(!existsSync(join(dir, "bad.cel")));
  writeFileSync(input, "@sheet S [csv]\n-> secret.csv");
  writeFileSync(join(dir, "secret.csv"), "name,amount\nsecret,1");
  assert.equal(run(rs, ["parse", input]).status, 1, "native CLI must not implicitly read external sources");
  function measure(bin, args) {
    for (let i = 0; i < 2; i++) ok(run(bin, args));
    const timings = [];
    for (let i = 0; i < 12; i++) {
      const start = performance.now();
      ok(run(bin, args));
      timings.push(performance.now() - start);
    }
    timings.sort((a, b) => a - b);
    return { p50: timings[5], p95: timings[11] };
  }
  results.push({ name: "version", cells: 0, ts: measure(process.execPath, [ts, "version"]), rust: measure(rs, ["version"]) });
  for (const [name, shape] of Object.entries(PERFORMANCE_SCENARIOS)) {
    const source = createNativeWorkbook(shape);
    writeFileSync(input, source);
    const expected = JSON.parse(ok(run(process.execPath, [ts, "parse", input])));
    assert.deepEqual(JSON.parse(ok(run(rs, ["parse", input]))), expected);
    results.push({ name, cells: shape.rows * shape.columns, ts: measure(process.execPath, [ts, "parse", input]), rust: measure(rs, ["parse", input]) });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
writeFileSync("native-results/cli.json", JSON.stringify(results, null, 2));
const lines = ["", "## native CLI cold process and file parity", "", "| Operation | Cells | Node/WASM p50 ms | Native p50 ms | Ratio |", "| --- | ---: | ---: | ---: | ---: |"];
for (const r of results) lines.push(`| ${r.name} | ${r.cells} | ${r.ts.p50.toFixed(3)} | ${r.rust.p50.toFixed(3)} | ${(r.ts.p50 / r.rust.p50).toFixed(2)}x |`);
const summary = lines.join("\n") + "\n";
console.log(summary);
appendFileSync("native-results/summary.md", summary);
