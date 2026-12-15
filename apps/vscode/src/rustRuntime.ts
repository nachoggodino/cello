import { createCelloRuntime } from "../../../packages/core/src/runtime.js";
import type { CelloRuntime } from "../../../packages/core/src/runtime.js";

let runtime: CelloRuntime | undefined;

/** The extension loads the packaged module once on activation. */
export async function initializeRustRuntime(bytes: Uint8Array): Promise<void> {
  runtime = await createCelloRuntime(new Uint8Array(bytes));
}

export function getRustRuntime(): CelloRuntime {
  if (!runtime) throw new Error("Cello runtime has not been initialized.");
  return runtime;
}

export function clearRustRuntime(): void {
  runtime = undefined;
}
