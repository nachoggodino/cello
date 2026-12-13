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
  document_edit_token: (id: number, revision: number, sheet: number, row: number, col: number, pointer: number, length: number, pretty: number) => number;
  document_insert_column: (id: number, revision: number, sheet: number, after: number, pretty: number) => number;
  document_append_sheet: (id: number, revision: number, pretty: number) => number;
  document_remove_sheet: (id: number, revision: number, sheet: number, pretty: number) => number;
  document_rename_sheet: (id: number, revision: number, sheet: number, pointer: number, length: number) => number;
  document_replace: (id: number, revision: number, pointer: number, length: number) => number;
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
  const functions = ["allocate", "release", "format_semantic", "open_document", "close_document",
    "document_revision", "document_source", "document_replace", "document_edit_scalar", "document_edit_token",
    "document_insert_row", "document_insert_column", "document_append_sheet", "document_remove_sheet",
    "document_rename_sheet"] as const;
  if (!(wasm.memory instanceof WebAssembly.Memory) || functions.some((name) => typeof wasm[name] !== "function")) {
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

const MAX_INDEX = 0xffffffff;
const validIndex = (value: number): boolean => Number.isSafeInteger(value) && value >= 0 && value < MAX_INDEX;
const validOptionalIndex = (value: number | undefined): boolean => value === undefined || validIndex(value);

function supportsCommand(command: EditorDocumentCommand): boolean {
  switch (command.type) {
    case "update-cell":
      return command.mode !== "raw" && [command.address.sheetIndex, command.address.rowIndex, command.address.colIndex].every(validIndex);
    case "add-row":
      return validIndex(command.sheetIndex) && validOptionalIndex(command.afterRowIndex);
    case "add-column":
      return validIndex(command.sheetIndex) && validOptionalIndex(command.afterColIndex);
    case "rename-sheet":
    case "remove-sheet":
      return validIndex(command.sheetIndex);
    case "add-sheet":
      return true;
    default:
      return false;
  }
}

function executeCommand(wasm: Wasm, id: number, revision: number, command: EditorDocumentCommand, pretty: number): number | undefined {
  switch (command.type) {
    case "add-row":
      return wasm.document_insert_row(id, revision, command.sheetIndex, command.afterRowIndex ?? MAX_INDEX, pretty);
    case "add-column":
      return wasm.document_insert_column(id, revision, command.sheetIndex, command.afterColIndex ?? MAX_INDEX, pretty);
    case "add-sheet":
      return wasm.document_append_sheet(id, revision, pretty);
    case "remove-sheet":
      return wasm.document_remove_sheet(id, revision, command.sheetIndex, pretty);
    case "rename-sheet":
      return withInput(wasm, command.name, (pointer, length) =>
        wasm.document_rename_sheet(id, revision, command.sheetIndex, pointer, length));
    case "update-cell": {
      const { sheetIndex, rowIndex, colIndex } = command.address;
      const edit = command.mode === "source" ? wasm.document_edit_token : wasm.document_edit_scalar;
      return withInput(wasm, command.source, (pointer, length) =>
        edit(id, revision, sheetIndex, rowIndex, colIndex, pointer, length, pretty));
    }
    default:
      return undefined;
  }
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
  const revision = (): number => Number(wasm.document_revision(id));
  return {
    dispose,
    tryCommand(source, command, layout) {
      if (!supportsCommand(command)) return undefined;
      try {
        // Until cutover, the reference editor owns source and history. Synchronize
        // source edits, undo and rejected candidates through the retained session.
        if (id && source !== currentSource) {
          if (!validIndex(revision()) || !withInput(wasm, source, (pointer, length) =>
            wasm.document_replace(id, revision(), pointer, length))) dispose();
          else currentSource = source;
        }
        if (!id) {
          id = withInput(wasm, source, (pointer, length) => wasm.open_document(pointer, length)) ?? 0;
          if (!id) return undefined;
          currentSource = source;
        }
        const expected = revision();
        if (!validIndex(expected)) { dispose(); return undefined; }
        if (!executeCommand(wasm, id, expected, command, layout === "pretty" ? 1 : 0)) return undefined;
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
