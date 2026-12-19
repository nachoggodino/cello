import { createWasmHost } from "../../../packages/core/src/wasm/host.js";
import type { WasmHost } from "../../../packages/core/src/wasm/host.js";
import { createRustCommandBackend } from "../../../packages/editor-core/src/rust-backend.js";
import type { RustCommandBackend } from "../../../packages/editor-core/src/rust-backend.js";
export type { RustCommandBackend } from "../../../packages/editor-core/src/rust-backend.js";

let loading: Promise<WasmHost> | undefined;
async function initialize(): Promise<WasmHost> {
  const response = await fetch(import.meta.env.BASE_URL + "cello-core.wasm");
  if (!response.ok) throw new Error("Rust engine unavailable");
  return createWasmHost(await response.arrayBuffer());
}
export function loadWasmHost(): Promise<WasmHost> {
  loading ??= initialize();
  return loading;
}
export async function loadRustCommandBackend(): Promise<RustCommandBackend> {
  return createRustCommandBackend(await loadWasmHost());
}
