import { readFileSync } from "node:fs";
import { createEditorRuntime } from "../../dist/editor-core/src/public.js";

// Exercise the published host against the low-level WASM ABI. These are
// integration checks, not a new TypeScript semantic oracle.
const runtime = await createEditorRuntime(readFileSync("dist/core/src/cello-core.wasm"));
export function createNativeTestSession(options) {
  const { session, dispose } = runtime.createEditorSession(options);
  return Object.assign(session, { dispose });
}
