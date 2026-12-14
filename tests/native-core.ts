import { readFileSync } from "node:fs";
import { createCelloRuntime } from "../packages/core/src/runtime.js";

// Functional tests exercise the actual WASM runtime and its public contract.
// The differential reference remains in dedicated comparison scripts.
export const runtime = await createCelloRuntime(readFileSync("dist/core/src/cello-core.wasm"));
export const { parse, parseDocument, formatSource, evaluate, render, validate } = runtime;
