// Node is only the host: the distributed WASM asset is identical to the
// playground and VSIX module. Load it lazily, once per CLI process.
import { readFile } from "node:fs/promises";
import type { CelloRuntime } from "../../core/src/runtime.js";

let runtime: Promise<CelloRuntime> | undefined;
export function loadRuntime(): Promise<CelloRuntime> {
  return runtime ??= Promise.all([
    import("../../core/src/runtime.js"),
    readFile(new URL(import.meta.resolve("@nachoggodino/cello/cello-core.wasm")))
  ]).then(([module, bytes]) => module.createCelloRuntime(bytes));
}
