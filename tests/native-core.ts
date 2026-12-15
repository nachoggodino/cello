import { readFileSync } from "node:fs";
import { createCelloRuntime } from "../packages/core/src/runtime.js";
import { createWasmHost } from "../packages/core/src/wasm/host.js";
import { computedCellValues } from "../packages/editor-core/src/semantic-evaluation.js";
import type { ParseOptions } from "../packages/core/src/shared/types.js";

// Functional tests exercise the actual WASM runtime and its public contract.
// The differential reference remains in dedicated comparison scripts.
export const runtime = await createCelloRuntime(readFileSync("dist/core/src/cello-core.wasm"));
export const { parse, parseDocument, formatSource, evaluate, render, validate } = runtime;

export const host = await createWasmHost(readFileSync("dist/core/src/cello-core.wasm"));
export async function evaluateEditorWorkbookSource(source: string, options: { parse?: ParseOptions } = {}) {
  return computedCellValues(await runtime.evaluate(source, options.parse));
}
