import type { ParseOptions } from "../shared/types.js";

export type Layout = "compact" | "pretty";
export type HistoryMode = "source" | "visual";
export const historyMode = (mode: HistoryMode): number => (mode === "source" ? 1 : 0);
export type ParsePolicy = Pick<ParseOptions, "anonymousSheetName" | "externalLimits">;
export type WasmExternalInput = { path: string; resolvedPath: string; text: string } | { path: string; error: string };
export interface WasmCellEdit {
  sheet: number;
  row: number;
  col: number;
  replacement: string;
}
export interface WasmComputedCell {
  sheet: number;
  row: number;
  col: number;
  value: string | number | boolean | null;
}

export const numericExports = [
  "allocate",
  "view_filter_valid",
  "open_document",
  "open_document_incremental",
  "open_document_external",
  "close_document",
  "document_replace",
  "document_edit_scalar",
  "document_edit_token",
  "document_edit_cell",
  "document_edit_modifiers",
  "document_edit_header",
  "document_edit_default",
  "document_edit_batch",
  "document_edit_token_batch",
  "document_insert_row",
  "document_insert_column",
  "document_append_sheet",
  "document_remove_sheet",
  "document_rename_sheet",
  "document_set_sheet_layout",
  "document_save_view",
  "document_undo",
  "document_redo",
  "document_set_computed",
  "document_set_source",
  "document_set_history_limit",
  "document_detach_history",
  "history_open",
  "history_close",
  "history_clear",
  "history_record"
] as const;
export const packedExports = [
  "format_semantic",
  "format_semantic_range",
  "parse_native_document",
  "parse_workbook",
  "parse_workbook_external",
  "parse_document_external",
  "external_requests",
  "document_revision",
  "document_source",
  "document_snapshot",
  "document_workbook",
  "document_calculation",
  "document_calculation_delta",
  "document_summary",
  "document_command",
  "document_window",
  "document_visual_metadata",
  "document_project",
  "document_project_saved",
  "document_project_collated",
  "document_sort_keys",
  "document_saved_rules",
  "document_project_evaluated",
  "document_render_body",
  "document_parsed_blocks",
  "document_history_bytes",
  "document_history_depth",
  "history_depth",
  "history_travel"
] as const;
export type Wasm = { memory: WebAssembly.Memory; release: (pointer: number, length: number) => void } & Record<(typeof numericExports)[number], (...args: number[]) => number> &
  Record<(typeof packedExports)[number], (...args: number[]) => bigint>;

export const MAX_INDEX = 0xffffffff;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
export function requireIndexes(...values: number[]): void {
  if (!values.every((value) => Number.isSafeInteger(value) && value >= 0 && value <= MAX_INDEX)) {
    throw new Error("invalid document address or revision");
  }
}
function wellFormed(source: string): boolean {
  // TextEncoder replaces unpaired UTF-16 surrogates. Never alter source silently.
  for (let index = 0; index < source.length; index += 1) {
    const code = source.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = source.charCodeAt(++index);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    } else if (code >= 0xdc00 && code <= 0xdfff) return false;
  }
  return true;
}
export const layoutFlag = (layout: Layout): number => (layout === "pretty" ? 1 : 0);

export class WasmTransport {
  constructor(readonly e: Wasm) {}
  input<T>(value: string, fn: (pointer: number, length: number) => T): T {
    if (!wellFormed(value)) throw new Error("ill-formed UTF-16 source");
    return this.inputBytes(encoder.encode(value), fn);
  }
  inputBytes<T>(bytes: Uint8Array, fn: (pointer: number, length: number) => T): T {
    const ptr = this.e.allocate(bytes.length) >>> 0;
    try {
      new Uint8Array(this.e.memory.buffer, ptr, bytes.length).set(bytes);
      return fn(ptr, bytes.length);
    } finally {
      this.e.release(ptr, bytes.length);
    }
  }
  output(packed: bigint): string {
    if (packed === 0n) throw new Error("invalid document operation");
    const ptr = Number(packed & 0xffffffffn);
    const len = Number((packed >> 32n) & 0xffffffffn);
    try {
      return decoder.decode(new Uint8Array(this.e.memory.buffer, ptr, len));
    } finally {
      this.e.release(ptr, len);
    }
  }
  json(packed: bigint): unknown {
    return JSON.parse(this.output(packed)) as unknown;
  }
  encodeUnits(value: string): Uint8Array {
    const bytes = new Uint8Array(value.length * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < value.length; i++) view.setUint16(i * 2, value.charCodeAt(i), true);
    return bytes;
  }
  decodeUnits(packed: bigint): string {
    const ptr = Number(packed & 0xffffffffn),
      len = Number((packed >> 32n) & 0xffffffffn);
    try {
      if (len % 2 !== 0) throw new Error("invalid UTF-16 history");
      const view = new DataView(this.e.memory.buffer, ptr, len);
      const pieces: string[] = [];
      for (let i = 0; i < len; i += 8192) {
        const units: number[] = [];
        for (let j = i; j < Math.min(i + 8192, len); j += 2) units.push(view.getUint16(j, true));
        pieces.push(String.fromCharCode(...units));
      }
      return pieces.join("");
    } finally {
      this.e.release(ptr, len);
    }
  }
  externalInput<T>(source: string, external: readonly WasmExternalInput[], policy: ParsePolicy, fn: (ptr: number, len: number, ep: number, el: number) => T): T {
    if (external.length > 1024 || external.some((v) => !wellFormed(v.path) || ("error" in v ? !wellFormed(v.error) : !wellFormed(v.resolvedPath) || !wellFormed(v.text))))
      throw new Error("invalid external input");
    return this.input(source, (ptr, len) =>
      this.input(JSON.stringify({ external, anonymousSheetName: policy.anonymousSheetName, externalLimits: policy.externalLimits }), (ep, el) => fn(ptr, len, ep, el))
    );
  }
}
