import { createWasmHost } from "../../../packages/core/src/wasm/host.js";
import type { WasmHost } from "../../../packages/core/src/wasm/host.js";
import { createRustCommandBackend } from "../../../packages/editor-core/src/rust-backend.js";
import type { RustCommandBackend } from "../../../packages/editor-core/src/rust-backend.js";
export type { RustCommandBackend } from "../../../packages/editor-core/src/rust-backend.js";

type Formatter = (source: string, layout: "compact" | "pretty") => string | undefined;
let loading: Promise<WasmHost> | undefined;
async function initialize(): Promise<WasmHost> {
  const response = await fetch(import.meta.env.BASE_URL + "cello-core-experiment.wasm");
  if (!response.ok) throw new Error("Rust engine unavailable");
  return createWasmHost(await response.arrayBuffer());
}
async function loadWasm(): Promise<WasmHost | undefined> {
  try {
    loading ??= initialize();
    return await loading;
  } catch {
    loading = undefined;
    return undefined;
  }
}

export async function loadRustFormatter(): Promise<Formatter | undefined> {
  const host = await loadWasm();
  if (!host) return undefined;
  return (source, layout) => {
    try { return host.formatSource(source, layout); }
    catch { return undefined; }
  };
}

export async function loadRustCommandBackend(): Promise<RustCommandBackend | undefined> {
  const host = await loadWasm();
  return host && createRustCommandBackend(host);
}
