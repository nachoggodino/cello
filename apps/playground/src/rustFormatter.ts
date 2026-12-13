// Experimental opt-in adapter. The ordinary playground never loads this module.
import type { EditorDocumentCommand } from "@cello/editor-core";

type Layout = "compact" | "pretty";
type Wasm = {
  memory: WebAssembly.Memory;
  allocate: (length: number) => number;
  release: (pointer: number, length: number) => void;
  format_semantic: (pointer: number, length: number, pretty: number) => bigint;
  open_document: (pointer: number, length: number) => number;
  close_document: (id: number) => number;
  document_revision: (id: number) => bigint;
  document_edit_scalar: (id: number, revision: number, sheet: number, row: number, col: number, pointer: number, length: number, pretty: number) => number;
  document_insert_row: (id: number, revision: number, sheet: number, after: number, pretty: number) => number;
  document_source: (id: number) => bigint;
};

type Formatter = (source: string, layout: Layout) => string | undefined;
export interface RustCommandBackend {
  tryCommand(source: string, command: EditorDocumentCommand, layout: Layout): string | undefined;
  dispose(): void;
}
let loading: Promise<Wasm> | undefined;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

async function initialize(): Promise<Wasm> {
  const response = await fetch(import.meta.env.BASE_URL + "cello-core-experiment.wasm");
  if (!response.ok) throw new Error("Rust engine unavailable");
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
  const wasm = instance.exports as unknown as Wasm;
  if (typeof wasm.format_semantic !== "function" || typeof wasm.open_document !== "function" ||
      typeof wasm.document_insert_row !== "function" || typeof wasm.document_edit_scalar !== "function") {
    throw new Error("Unsupported Rust engine ABI");
  }
  return wasm;
}

async function loadWasm(): Promise<Wasm | undefined> {
  try {
    loading ??= initialize();
    return await loading;
  } catch {
    loading = undefined;
    return undefined;
  }
}

function wellFormed(source: string): boolean {
  // TextEncoder replaces unpaired UTF-16 surrogates, which would corrupt source.
  for (let index = 0; index < source.length; index += 1) {
    const code = source.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = source.charCodeAt(++index);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    } else if (code >= 0xdc00 && code <= 0xdfff) return false;
  }
  return true;
}

function withInput<T>(wasm: Wasm, source: string, call: (pointer: number, length: number) => T): T | undefined {
  if (!wellFormed(source)) return undefined;
  const input = encoder.encode(source);
  const pointer = wasm.allocate(input.length);
  try {
    new Uint8Array(wasm.memory.buffer, pointer, input.length).set(input);
    return call(pointer, input.length);
  } finally { wasm.release(pointer, input.length); }
}

function output(wasm: Wasm, packed: bigint | undefined): string | undefined {
  if (packed === undefined || packed === 0n) return undefined;
  const pointer = Number(packed & 0xffffffffn);
  const length = Number((packed >> 32n) & 0xffffffffn);
  try { return decoder.decode(new Uint8Array(wasm.memory.buffer, pointer, length)); }
  finally { wasm.release(pointer, length); }
}

export async function loadRustFormatter(): Promise<Formatter | undefined> {
  const wasm = await loadWasm();
  if (!wasm) return undefined;
  return (source, layout) => output(wasm, withInput(wasm, source, (pointer, length) =>
    wasm.format_semantic(pointer, length, layout === "pretty" ? 1 : 0)));
}

export async function loadRustCommandBackend(): Promise<RustCommandBackend | undefined> {
  const wasm = await loadWasm();
  if (!wasm) return undefined;
  let id = 0;
  let currentSource: string | undefined;
  const dispose = () => {
    if (id) wasm.close_document(id);
    id = 0;
    currentSource = undefined;
  };
  return {
    dispose,
    tryCommand(source, command, layout) {
      if (command.type !== "add-row" && !(command.type === "update-cell" && command.mode === "content")) return undefined;
      try {
        // TypeScript remains source-authoritative. Any source edit, undo, fallback,
        // or rejected candidate forces the Rust mirror to reopen on the next command.
        if (source !== currentSource || !id) {
          dispose();
          id = withInput(wasm, source, (pointer, length) => wasm.open_document(pointer, length)) ?? 0;
          if (!id) return undefined;
          currentSource = source;
        }
        const revision = Number(wasm.document_revision(id));
        if (!Number.isSafeInteger(revision) || revision < 0 || revision >= 0xffffffff) { dispose(); return undefined; }
        const pretty = layout === "pretty" ? 1 : 0;
        let success: number | undefined;
        if (command.type === "add-row") {
          success = wasm.document_insert_row(id, revision, command.sheetIndex, command.afterRowIndex ?? 0xffffffff, pretty);
        } else {
          const { sheetIndex, rowIndex, colIndex } = command.address;
          if (![sheetIndex, rowIndex, colIndex].every((n) => Number.isSafeInteger(n) && n >= 0 && n < 0xffffffff)) return undefined;
          success = withInput(wasm, command.source, (pointer, length) =>
            wasm.document_edit_scalar(id, revision, sheetIndex, rowIndex, colIndex, pointer, length, pretty));
        }
        if (!success) return undefined;
        currentSource = output(wasm, wasm.document_source(id));
        if (currentSource === undefined) dispose();
        return currentSource;
      } catch {
        dispose();
        return undefined;
      }
    }
  };
}
