import type { TableViewProjection, TableViewRow } from "../shared/table-view-engine.js";
import type { ViewColumnRule } from "../shared/types.js";

interface ProjectionExports {
  memory: WebAssembly.Memory;
  allocate(length: number): number;
  release(pointer: number, length: number): void;
  view_project_rows(pointer: number, length: number): bigint;
  view_filter_valid(pointer: number, length: number): number;
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const encoder = new TextEncoder();
const maxBytes = 64 * 1024 * 1024;

// This is transport, not another table engine. Text collation remains a host
// capability, exactly as with the retained Rust document ABI.
class Input {
  private bytes = new Uint8Array(1024);
  private length = 0;
  private reserve(count: number): DataView {
    const end = this.length + count;
    if (end > maxBytes) throw new Error("Table projection input limit.");
    if (end > this.bytes.length) {
      const next = new Uint8Array(Math.min(maxBytes, Math.max(end, this.bytes.length * 2)));
      next.set(this.bytes);
      this.bytes = next;
    }
    const view = new DataView(this.bytes.buffer, this.length, count);
    this.length = end;
    return view;
  }
  byte(n: number) {
    this.reserve(1).setUint8(0, n);
  }
  u32(n: number) {
    this.reserve(4).setUint32(0, n, true);
  }
  number(n: number) {
    this.reserve(8).setFloat64(0, n, true);
  }
  text(s: string) {
    const bytes = encoder.encode(s);
    this.u32(bytes.length);
    const target = this.reserve(bytes.length);
    new Uint8Array(target.buffer, target.byteOffset, target.byteLength).set(bytes);
  }
  finish() {
    return this.bytes.subarray(0, this.length);
  }
}

export interface NativeViewEngine {
  project(rows: readonly TableViewRow[], rules: readonly ViewColumnRule[]): TableViewProjection;
  filterValid(source: string): boolean;
}

export async function createNativeViewEngine(encoded: string): Promise<NativeViewEngine> {
  const compressed = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  const bytes = await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const { instance } = await WebAssembly.instantiate(bytes, {
    cello_host: {
      parse_number(pointer: number, length: number) {
        return Number(decoder.decode(new Uint8Array(exports.memory.buffer, pointer, length)));
      },
      format_number(value: number) {
        const text = encoder.encode(String(value));
        const pointer = exports.allocate(text.length);
        new Uint8Array(exports.memory.buffer, pointer, text.length).set(text);
        return (BigInt(text.length) << 32n) | BigInt(pointer >>> 0);
      }
    }
  });
  const exports = instance.exports as unknown as ProjectionExports;
  return createProjectionTransport(exports);
}

function createProjectionTransport(exports: ProjectionExports): NativeViewEngine {
  function withInput<T>(bytes: Uint8Array, run: (pointer: number, length: number) => T): T {
    const pointer = exports.allocate(bytes.length);
    try {
      new Uint8Array(exports.memory.buffer, pointer, bytes.length).set(bytes);
      return run(pointer, bytes.length);
    } finally {
      exports.release(pointer, bytes.length);
    }
  }
  return {
    filterValid: (source) => withInput(encoder.encode(source), (pointer, length) => Boolean(exports.view_filter_valid(pointer, length))),
    project(rows, rules) {
      const input = encodeProjection(rows, rules);
      return withInput(input.finish(), (pointer, length) => {
        const packed = exports.view_project_rows(pointer, length);
        if (!packed) throw new Error("Native table projection rejected input.");
        const output = Number(packed & 0xffffffffn),
          size = Number(packed >> 32n);
        try {
          const view = new DataView(exports.memory.buffer, output, size);
          const visibleRowIndices: number[] = [];
          for (let offset = 4; offset < size; offset += 4) {
            const row = rows[view.getUint32(offset, true)];
            if (!row) throw new Error("Invalid native projection row");
            visibleRowIndices.push(row.rowIndex);
          }
          return { visibleRowIndices, hiddenRowCount: view.getUint32(0, true) };
        } finally {
          exports.release(output, size);
        }
      });
    }
  };
}

function encodeProjection(rows: readonly TableViewRow[], rules: readonly ViewColumnRule[]): Input {
  const input = new Input();
  input.u32(rows.length);
  for (const row of rows) {
    input.byte(Number(row.header));
    input.u32(row.cells.length);
    for (const cell of row.cells) encodeCell(input, cell);
  }
  input.u32(rules.length);
  for (const rule of rules) {
    input.text(rule.filter ?? "");
    input.byte(rule.sort === "asc" ? 1 : rule.sort === "desc" ? 2 : 0);
  }
  encodeRanks(
    input,
    rows,
    rules.findIndex((rule) => rule.sort)
  );
  return input;
}

function encodeCell(input: Input, cell: TableViewRow["cells"][number] | undefined): void {
  if (!cell) {
    input.byte(0);
    return;
  }
  const value = cell.value;
  if (typeof value === "number" && Number.isFinite(value)) {
    input.byte(1);
    input.number(value);
  } else if (typeof value === "boolean") {
    input.byte(2);
    input.byte(Number(value));
  } else if (typeof value === "string") {
    input.byte(3);
    input.text(cell.display);
  } else input.byte(0);
}

function encodeRanks(input: Input, rows: readonly TableViewRow[], col: number): void {
  const keys =
    col < 0
      ? []
      : [
          ...new Set(
            rows.flatMap((row) => {
              const cell = row.cells[col];
              return !row.header && typeof cell?.value === "string" && cell.display.trim() ? [cell.display] : [];
            })
          )
        ].sort(collator.compare);
  input.u32(keys.length);
  let rank = 0;
  let previous: string | undefined;
  for (const key of keys) {
    if (previous !== undefined && collator.compare(previous, key) !== 0) rank++;
    input.text(key);
    input.u32(rank);
    previous = key;
  }
}
