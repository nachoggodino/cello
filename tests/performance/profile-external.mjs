// Diagnostic-only measurement of actual native external document transport.
import { readFileSync } from "node:fs";
import { createForeignWorkbook, PERFORMANCE_SCENARIOS } from "./fixtures.mjs";
const bytes = readFileSync("dist/core/src/cello-core.wasm");
const { instance } = await WebAssembly.instantiate(bytes);
const e = instance.exports,
  encoder = new TextEncoder(),
  decoder = new TextDecoder();
function input(text) {
  const b = encoder.encode(text),
    ptr = e.allocate(b.length) >>> 0;
  new Uint8Array(e.memory.buffer, ptr, b.length).set(b);
  return [ptr, b.length];
}
for (const size of ["medium", "large"]) {
  const f = createForeignWorkbook(PERFORMANCE_SCENARIOS[size]);
  const source = input(f.source);
  const external = input(JSON.stringify({ external: [{ path: "representative.csv", resolvedPath: "/representative/representative.csv", text: f.externalText }] }));
  const results = [];
  for (let i = 0; i < 12; i++) {
    const a = performance.now();
    const packed = e.parse_document_external(...source, ...external);
    const b = performance.now();
    const ptr = Number(packed & 0xffffffffn),
      len = Number((packed >> 32n) & 0xffffffffn);
    const json = decoder.decode(new Uint8Array(e.memory.buffer, ptr, len));
    e.release(ptr, len);
    const c = performance.now();
    const ast = JSON.parse(json);
    const end = performance.now();
    if (ast.workbook.sheets[0].rows.length !== PERFORMANCE_SCENARIOS[size].rows + 1) throw Error("invalid profile");
    if (i >= 3) results.push({ native: b - a, decode: c - b, parse: end - c, bytes: len });
  }
  e.release(...source);
  e.release(...external);
  const result = Object.fromEntries(["native", "decode", "parse", "bytes"].map((k) => [k, results.map((r) => r[k]).sort((a, b) => a - b)[4]]));
  console.log("EXTERNAL_PROFILE", size, JSON.stringify(result));
}
