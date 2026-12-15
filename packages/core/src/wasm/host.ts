import { decodeWorkbook, decodeDocument } from "./wire.js";
import { WasmTransport, numericExports, packedExports, requireIndexes, layoutFlag } from "./abi.js";
import type { Wasm, Layout, ParsePolicy, WasmExternalInput } from "./abi.js";
import { WasmDocument } from "./document.js";
import { createHistory } from "./history.js";
export type { WasmDocument } from "./document.js";
export type { WasmCellEdit, WasmComputedCell, WasmExternalInput } from "./abi.js";
export type WasmHistory = ReturnType<typeof createHistory>;

export async function createWasmHost(bytes: BufferSource) {
  const start = performance.now();
  const { instance } = await WebAssembly.instantiate(bytes);
  const initializationMs = performance.now() - start;
  const e = instance.exports as unknown as Wasm;
  if (!(e.memory instanceof WebAssembly.Memory) || ["release", ...numericExports, ...packedExports].some((name) => typeof instance.exports[name] !== "function")) {
    throw new Error("Unsupported Rust engine ABI");
  }
  return hostApi(new WasmTransport(e), initializationMs);
}

function hasPolicy(policy: ParsePolicy): boolean {
  return policy.anonymousSheetName !== undefined || policy.externalLimits !== undefined;
}
function openDocument(transport: WasmTransport, source: string, incremental: boolean, external: readonly WasmExternalInput[], policy: ParsePolicy): WasmDocument {
  const { e } = transport;
  const id =
    (external.length || hasPolicy(policy)
      ? transport.externalInput(source, external, policy, e.open_document_external)
      : transport.input(source, incremental ? e.open_document_incremental : e.open_document)) >>> 0;
  if (!id) throw new Error("unsupported source");
  return new WasmDocument(transport, id);
}
function hostApi(transport: WasmTransport, initializationMs: number) {
  const { e } = transport;
  return {
    initializationMs,
    open: (source: string, incremental = false, external: readonly WasmExternalInput[] = [], policy: ParsePolicy = {}) =>
      openDocument(transport, source, incremental, external, policy),
    createHistory: (limit: number) => createHistory(transport, limit),
    memoryBytes: () => e.memory.buffer.byteLength,
    filterValid: (source: string) => Boolean(transport.input(source, e.view_filter_valid)),
    formatSource(source: string, layout: Layout, range?: { start: number; end: number }) {
      if (range) requireIndexes(range.start, range.end);
      return transport.output(
        transport.input(source, (ptr, len) =>
          range ? e.format_semantic_range(ptr, len, layoutFlag(layout), range.start, range.end) : e.format_semantic(ptr, len, layoutFlag(layout))
        )
      );
    },
    externalRequests(source: string) {
      return transport.json(transport.input(source, e.external_requests)) as string[];
    },
    parseWorkbook(source: string, external: readonly WasmExternalInput[] = [], policy: ParsePolicy = {}) {
      return decodeWorkbook(
        transport.json(
          external.length || hasPolicy(policy) ? transport.externalInput(source, external, policy, e.parse_workbook_external) : transport.input(source, e.parse_workbook)
        )
      );
    },
    parseDocument(source: string, external: readonly WasmExternalInput[] = [], policy: ParsePolicy = {}) {
      return decodeDocument(
        transport.json(
          external.length || hasPolicy(policy) ? transport.externalInput(source, external, policy, e.parse_document_external) : transport.input(source, e.parse_native_document)
        )
      );
    }
  };
}
export type WasmHost = Awaited<ReturnType<typeof createWasmHost>>;
