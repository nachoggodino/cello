import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { formatSource } from "../../dist/core/src/index.js";
import { createNativeWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";

const binary = resolve("packages/core-rust/target/release/cello-core-experiment");
const samples = 30;
const layouts = ["compact", "pretty"];

if (process.argv[2] === "--sample") {
  const layout = process.argv[3];
  const source = readFileSync(0, "utf8");
  for (let i = 0; i < 5; i++) formatSource(source, { layout });
  const timings = [];
  let checksum = 0;
  for (let i = 0; i < samples; i++) {
    const start = performance.now();
    const result = formatSource(source, { layout });
    timings.push(performance.now() - start);
    checksum ^= result.length;
  }
  timings.sort((a, b) => a - b);
  const percentile = (p) => timings[Math.ceil(samples * p) - 1];
  console.log(JSON.stringify({ p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), checksum }));
} else {
  const scenarios = { ...PERFORMANCE_SCENARIOS, stress: { rows: 6250, columns: 16 } };
  const edgeCases = [
    "@sheet Report\n@header | A | B |\n| 1 | 22 |",
    "// keep\r\n@sheet Report\r\n@header | A | B |\r\n\r\n| 1 | 2 |\r\n",
    "@sheet Report\n| alpha | 22 |\n// keep\n| beta | 3 |\n"
  ];
  const temporary = mkdtempSync(join(tmpdir(), "cello-rust-"));
  const report = [];
  try {
    for (const source of edgeCases) {
      for (const layout of layouts) compare(source, layout);
    }
    for (const [scenario, dimensions] of Object.entries(scenarios)) {
      const source = createNativeWorkbook(dimensions);
      for (const layout of layouts) {
        compare(source, layout);
        const ts = measure(process.execPath, [process.argv[1], "--sample", layout], source, temporary);
        const rust = measure(binary, ["bench", layout, String(samples)], source, temporary);
        report.push({
          scenario,
          cells: dimensions.rows * dimensions.columns,
          layout,
          typescript: ts,
          rust,
          speedupP50: ts.p50 / rust.p50
        });
      }
    }
    mkdirSync("rust-experiment-results", { recursive: true });
    writeFileSync("rust-experiment-results/format.json", JSON.stringify({ samples, node: process.version, platform: process.platform, arch: process.arch, report }, null, 2));
    const lines = [
      "## Native Rust formatter experiment (plain ASCII subset)",
      "",
      "Full TypeScript formatter vs limited Rust prototype. Exact output checked before measurement. Not full semantic parity.",
      "",
      "| Cells | Layout | TS p50 ms | Rust p50 ms | Speedup | TS peak RSS MiB | Rust peak RSS MiB | TS CPU s | Rust CPU s |",
      "| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
    ];
    for (const row of report) {
      const { typescript: ts, rust } = row;
      lines.push(`| ${row.cells} | ${row.layout} | ${ts.p50.toFixed(3)} | ${rust.p50.toFixed(3)} | ${row.speedupP50.toFixed(2)}x | ${(ts.rssKiB / 1024).toFixed(1)} | ${(rust.rssKiB / 1024).toFixed(1)} | ${ts.cpuSeconds.toFixed(3)} | ${rust.cpuSeconds.toFixed(3)} |`);
    }
    const summary = lines.join("\n") + "\n";
    console.log(summary);
    writeFileSync("rust-experiment-results/summary.md", summary);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function run(executable, args, source) {
  const result = spawnSync(executable, args, { input: source, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  return result.stdout;
}

function compare(source, layout) {
  const expected = formatSource(source, { layout });
  assert.equal(run(binary, ["format", layout], source), expected);
  assert.equal(run(binary, ["format", layout], expected), expected);
}

function measure(executable, args, source, temporary) {
  const timeFile = join(temporary, "time.txt");
  const stdout = run("/usr/bin/time", ["-f", "%M %U %S", "-o", timeFile, executable, ...args], source);
  const [rssKiB, user, system] = readFileSync(timeFile, "utf8").trim().split(/\s+/).map(Number);
  return { ...JSON.parse(stdout), rssKiB, cpuSeconds: user + system };
}
