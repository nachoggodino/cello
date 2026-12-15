/** Shared WASM transport for Cello hosts. Rust owns parsing and document state. */
import type { DocumentSummary, ParsedCelloDocument, ParseOptions, VisualRowNode, VisualMetadata, ViewColumnRule, WorkbookAst } from "../shared/types.js";
import type { TableViewProjection } from "../shared/table-view-engine.js";
import type { CalculationDelta, CalculationInput } from "../evaluator/calculation.js";

type Layout = "compact" | "pretty";
type HistoryMode = "source" | "visual";
const historyMode = (mode: HistoryMode): number => (mode === "source" ? 1 : 0);
type ParsePolicy = Pick<ParseOptions, "anonymousSheetName" | "externalLimits">;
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

const numericExports = [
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
const packedExports = [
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
type Wasm = { memory: WebAssembly.Memory; release: (pointer: number, length: number) => void } & Record<(typeof numericExports)[number], (...args: number[]) => number> &
  Record<(typeof packedExports)[number], (...args: number[]) => bigint>;

const MAX_INDEX = 0xffffffff;
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });
function requireIndexes(...values: number[]): void {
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
const layoutFlag = (layout: Layout): number => (layout === "pretty" ? 1 : 0);

export async function createWasmHost(bytes: BufferSource) {
  const start = performance.now();
  const { instance } = await WebAssembly.instantiate(bytes);
  const initializationMs = performance.now() - start;
  const e = instance.exports as unknown as Wasm;
  if (!(e.memory instanceof WebAssembly.Memory) || ["release", ...numericExports, ...packedExports].some((name) => typeof instance.exports[name] !== "function")) {
    throw new Error("Unsupported Rust engine ABI");
  }

  function input<T>(value: string, fn: (pointer: number, length: number) => T): T {
    if (!wellFormed(value)) throw new Error("ill-formed UTF-16 source");
    return inputBytes(encoder.encode(value), fn);
  }
  function inputBytes<T>(bytes: Uint8Array, fn: (pointer: number, length: number) => T): T {
    const ptr = e.allocate(bytes.length) >>> 0;
    try {
      new Uint8Array(e.memory.buffer, ptr, bytes.length).set(bytes);
      return fn(ptr, bytes.length);
    } finally {
      e.release(ptr, bytes.length);
    }
  }
  function output(packed: bigint): string {
    if (packed === 0n) throw new Error("invalid document operation");
    const ptr = Number(packed & 0xffffffffn);
    const len = Number((packed >> 32n) & 0xffffffffn);
    try {
      return decoder.decode(new Uint8Array(e.memory.buffer, ptr, len));
    } finally {
      e.release(ptr, len);
    }
  }
  const json = <T>(packed: bigint): T => JSON.parse(output(packed)) as T;
  function encodeUnits(value: string): Uint8Array {
    const bytes = new Uint8Array(value.length * 2);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < value.length; i++) view.setUint16(i * 2, value.charCodeAt(i), true);
    return bytes;
  }
  function decodeUnits(packed: bigint): string {
    const ptr = Number(packed & 0xffffffffn),
      len = Number((packed >> 32n) & 0xffffffffn);
    try {
      if (len % 2 !== 0) throw new Error("invalid UTF-16 history");
      const view = new DataView(e.memory.buffer, ptr, len);
      const pieces: string[] = [];
      for (let i = 0; i < len; i += 8192) {
        const units: number[] = [];
        for (let j = i; j < Math.min(i + 8192, len); j += 2) units.push(view.getUint16(j, true));
        pieces.push(String.fromCharCode(...units));
      }
      return pieces.join("");
    } finally {
      e.release(ptr, len);
    }
  }
  function createHistory(limit: number) {
    requireIndexes(limit);
    const id = e.history_open(limit) >>> 0;
    if (!id) throw new Error("invalid history limit");
    let closed = false;
    const live = () => {
      if (closed) throw new Error("closed history");
    };
    return {
      record(before: string, after: string, mode: HistoryMode, recording: "push" | "merge" = "push", group?: string) {
        live();
        const flags = (group === undefined ? 0 : 1) | (recording === "merge" ? 2 : 0);
        return inputBytes(encodeUnits(before), (bp, bl) =>
          inputBytes(encodeUnits(after), (ap, al) =>
            inputBytes(encodeUnits(group ?? ""), (gp, gl) => Boolean(e.history_record(id, bp, bl, ap, al, historyMode(mode), gp, gl, flags)))
          )
        );
      },
      travel(source: string, mode: HistoryMode, redo: boolean) {
        live();
        const packed = inputBytes(encodeUnits(source), (ptr, len) => e.history_travel(id, ptr, len, historyMode(mode), Number(redo)));
        return packed === 0n ? undefined : decodeUnits(packed);
      },
      depth(mode: HistoryMode) {
        live();
        const value = e.history_depth(id, historyMode(mode));
        if (value === -1n || value === 0xffffffffffffffffn) throw new Error("invalid history");
        return { undoDepth: Number(value & 0xffffffffn), redoDepth: Number((value >> 32n) & 0xffffffffn) };
      },
      clear() {
        live();
        if (!e.history_clear(id)) throw new Error("invalid history");
      },
      close() {
        if (!closed) {
          e.history_close(id);
          closed = true;
        }
      }
    };
  }
  const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
  const hasPolicy = (policy: ParsePolicy) => policy.anonymousSheetName !== undefined || policy.externalLimits !== undefined;
  function externalInput<T>(source: string, external: readonly WasmExternalInput[], policy: ParsePolicy, fn: (ptr: number, len: number, ep: number, el: number) => T): T {
    if (external.length > 1024 || external.some((v) => !wellFormed(v.path) || ("error" in v ? !wellFormed(v.error) : !wellFormed(v.resolvedPath) || !wellFormed(v.text))))
      throw new Error("invalid external input");
    return input(source, (ptr, len) =>
      input(JSON.stringify({ external, anonymousSheetName: policy.anonymousSheetName, externalLimits: policy.externalLimits }), (ep, el) => fn(ptr, len, ep, el))
    );
  }
  function open(source: string, incremental = false, external: readonly WasmExternalInput[] = [], policy: ParsePolicy = {}) {
    const id =
      (external.length || hasPolicy(policy)
        ? externalInput(source, external, policy, e.open_document_external)
        : input(source, incremental ? e.open_document_incremental : e.open_document)) >>> 0;
    if (!id) throw new Error("unsupported source");
    let closed = false;
    function live(): void {
      if (closed) throw new Error("closed document");
    }
    function revision(): number {
      live();
      const value = Number(e.document_revision(id));
      requireIndexes(value);
      return value;
    }
    function mutate(fn: (...args: number[]) => number, ...args: number[]): boolean {
      live();
      requireIndexes(...args);
      return Boolean(fn(id, ...args));
    }
    function mutateText(fn: (...args: number[]) => number, value: string, args: number[], tail: number[] = []): boolean {
      live();
      requireIndexes(...args, ...tail);
      return Boolean(input(value, (ptr, len) => fn(id, ...args, ptr, len, ...tail)));
    }
    let cachedSort = "";
    function project(sheet: number, rules: readonly ViewColumnRule[]): TableViewProjection {
      live();
      requireIndexes(sheet);
      return json(input(JSON.stringify(rules), (ptr, len) => e.document_project(id, sheet, ptr, len)));
    }
    function projectCollated(sheet: number, rules: readonly ViewColumnRule[], evaluated = false): TableViewProjection {
      live();
      requireIndexes(sheet);
      const col = rules.findIndex((rule) => rule.sort);
      if (col < 0) return evaluated ? json(input(JSON.stringify(rules), (ptr, len) => e.document_project_evaluated(id, sheet, ptr, len))) : project(sheet, rules);
      const rev = revision();
      const key = `${rev}:${sheet}:${col}:${String(evaluated)}`;
      let ranks: Record<string, number> | null = null;
      if (cachedSort !== key) {
        const keys = json<string[]>(e.document_sort_keys(id, sheet, col, Number(evaluated)));
        keys.sort(collator.compare);
        ranks = Object.create(null) as Record<string, number>;
        let rank = 0;
        let previous: string | undefined;
        for (const value of keys) {
          if (previous !== undefined && collator.compare(previous, value) !== 0) rank++;
          ranks[value] = rank;
          previous = value;
        }
      }
      const result = json<TableViewProjection>(input(JSON.stringify({ rules, ranks, evaluated }), (ptr, len) => e.document_project_collated(id, sheet, rev, ptr, len)));
      cachedSort = key;
      return result;
    }
    return {
      get revision() {
        return revision();
      },
      get parsedBlocks() {
        live();
        return Number(e.document_parsed_blocks(id));
      },
      historyBytes() {
        live();
        return Number(e.document_history_bytes(id));
      },
      historyDepth(mode: HistoryMode) {
        live();
        const value = e.document_history_depth(id, historyMode(mode));
        if (value === -1n || value === 0xffffffffffffffffn) throw new Error("invalid history");
        return { undoDepth: Number(value & 0xffffffffn), redoDepth: Number((value >> 32n) & 0xffffffffn) };
      },
      setHistoryLimit(limit: number) {
        return mutate(e.document_set_history_limit, limit);
      },
      detachHistory() {
        return mutate(e.document_detach_history);
      },
      source() {
        live();
        return output(e.document_source(id));
      },
      workbook(expected = revision()) {
        live();
        requireIndexes(expected);
        return json<WorkbookAst>(e.document_workbook(id, expected));
      },
      summary(expected = revision()) {
        live();
        requireIndexes(expected);
        return json<DocumentSummary>(e.document_summary(id, expected));
      },
      calculationDelta(base: number, expected = revision()) {
        live();
        requireIndexes(base, expected);
        if (expected !== revision()) throw new Error("stale revision");
        const packed = e.document_calculation_delta(id, expected, base);
        return packed === 0n ? undefined : json<CalculationDelta>(packed);
      },
      calculation(expected = revision()) {
        live();
        requireIndexes(expected);
        return json<CalculationInput>(e.document_calculation(id, expected));
      },
      snapshot(expected = revision()) {
        live();
        requireIndexes(expected);
        return json<ParsedCelloDocument>(e.document_snapshot(id, expected));
      },
      visualMetadata(expected = revision()) {
        live();
        requireIndexes(expected);
        return json<VisualMetadata>(e.document_visual_metadata(id, expected));
      },
      window(sheet: number, start: number, count: number, expected = revision()) {
        live();
        requireIndexes(sheet, start, count, expected);
        return json<VisualRowNode[]>(e.document_window(id, expected, sheet, start, count));
      },
      replace(expected: number, source: string) {
        return mutateText(e.document_replace, source, [expected]);
      },
      setSource(expected: number, source: string, recording: "push" | "merge" = "push", group?: string) {
        live();
        requireIndexes(expected);
        const flags = (group === undefined ? 0 : 1) | (recording === "merge" ? 2 : 0);
        return Boolean(input(source, (ptr, len) => input(group ?? "", (groupPtr, groupLen) => e.document_set_source(id, expected, ptr, len, groupPtr, groupLen, flags))));
      },
      command(expected: number, command: unknown, layout: Layout = "compact") {
        live();
        requireIndexes(expected);
        return json<{ ok: true } | { ok: false; reason: "invalid-command" | "unsupported-source-region"; message: string }>(
          input(JSON.stringify(command), (ptr, len) => e.document_command(id, expected, ptr, len, layoutFlag(layout)))
        );
      },
      edit(expected: number, sheet: number, row: number, col: number, value: string, layout: Layout = "compact") {
        return mutateText(e.document_edit_scalar, value, [expected, sheet, row, col], [layoutFlag(layout)]);
      },
      editToken(expected: number, sheet: number, row: number, col: number, value: string, layout: Layout = "compact") {
        return mutateText(e.document_edit_token, value, [expected, sheet, row, col], [layoutFlag(layout)]);
      },
      batch(expected: number, edits: readonly WasmCellEdit[], layout: Layout = "compact", token = false) {
        live();
        requireIndexes(expected);
        if (edits.length > 10_000) throw new Error("invalid batch");
        const encoded = edits
          .map(({ sheet, row, col, replacement }) => {
            requireIndexes(sheet, row, col);
            if (typeof replacement !== "string" || /[\r\n]/.test(replacement)) throw new Error("invalid batch value");
            return [sheet, row, col, replacement].join("\t");
          })
          .join("\n");
        return mutateText(token ? e.document_edit_token_batch : e.document_edit_batch, encoded, [expected], [layoutFlag(layout)]);
      },
      editDefault(expected: number, sheet: number, col: number, value: string, layout: Layout = "compact") {
        return mutateText(e.document_edit_default, value, [expected, sheet, col], [layoutFlag(layout)]);
      },
      editHeader(
        expected: number,
        sheet: number,
        columns: readonly number[],
        op: "replace" | "toggle" | "set" | "width" | "fit" | "header",
        key = "",
        value = "",
        layout: Layout = "compact"
      ) {
        requireIndexes(sheet, ...columns);
        return mutateText(e.document_edit_header, JSON.stringify({ sheet, columns, op, key, value }), [expected], [layoutFlag(layout)]);
      },
      editModifiers(
        expected: number,
        addresses: readonly { sheet: number; row: number; col: number }[],
        rowScope: boolean,
        op: "replace" | "toggle" | "set" | "wrap" | "clear",
        key = "",
        value = "",
        layout: Layout = "compact"
      ) {
        for (const a of addresses) requireIndexes(a.sheet, a.row, a.col);
        return mutateText(e.document_edit_modifiers, JSON.stringify({ addresses, rowScope, op, key, value }), [expected], [layoutFlag(layout)]);
      },
      editCell(expected: number, sheet: number, row: number, col: number, value: string, mode: "source" | "content" | "raw", layout: Layout = "compact") {
        return mutateText(e.document_edit_cell, value, [expected, sheet, row, col], [mode === "source" ? 0 : mode === "content" ? 1 : 2, layoutFlag(layout)]);
      },
      insertRow(expected: number, sheet: number, after?: number, layout: Layout = "compact") {
        return mutate(e.document_insert_row, expected, sheet, after ?? MAX_INDEX, layoutFlag(layout));
      },
      insertColumn(expected: number, sheet: number, after?: number, layout: Layout = "compact") {
        return mutate(e.document_insert_column, expected, sheet, after ?? MAX_INDEX, layoutFlag(layout));
      },
      appendSheet(expected: number, layout: Layout = "compact") {
        return mutate(e.document_append_sheet, expected, layoutFlag(layout));
      },
      removeSheet(expected: number, sheet: number, layout: Layout = "compact") {
        return mutate(e.document_remove_sheet, expected, sheet, layoutFlag(layout));
      },
      saveView(expected: number, sheet: number, name: string, columns: readonly { filter?: string; sort?: "asc" | "desc" }[], layout: Layout = "compact") {
        return mutateText(e.document_save_view, JSON.stringify({ name, columns }), [expected, sheet], [layoutFlag(layout)]);
      },
      setSheetLayout(expected: number, sheet: number, field: "columns" | "rows", enabled: boolean, layout: Layout = "compact") {
        return mutate(e.document_set_sheet_layout, expected, sheet, field === "columns" ? 0 : 1, Number(enabled), layoutFlag(layout));
      },
      renameSheet(expected: number, sheet: number, name: string, layout: Layout = "compact") {
        return mutateText(e.document_rename_sheet, name, [expected, sheet], [layoutFlag(layout)]);
      },
      undo(expected: number, mode: HistoryMode = "visual") {
        return mutate(e.document_undo, expected, historyMode(mode));
      },
      redo(expected: number, mode: HistoryMode = "visual") {
        return mutate(e.document_redo, expected, historyMode(mode));
      },
      setComputed(expected: number, values: readonly WasmComputedCell[]) {
        const accepted = mutateText(e.document_set_computed, JSON.stringify(values), [expected]);
        if (accepted) cachedSort = "";
        return accepted;
      },
      project,
      projectCollated,
      projectSaved(sheet: number, view: number) {
        live();
        requireIndexes(sheet, view);
        return json<TableViewProjection>(e.document_project_saved(id, sheet, view));
      },
      projectSavedCollated(sheet: number, view: number) {
        live();
        requireIndexes(sheet, view);
        return projectCollated(sheet, json<ViewColumnRule[]>(e.document_saved_rules(id, sheet, view)));
      },
      projectEvaluated(sheet: number, rules: readonly ViewColumnRule[]) {
        live();
        requireIndexes(sheet);
        return json<TableViewProjection>(input(JSON.stringify(rules), (ptr, len) => e.document_project_evaluated(id, sheet, ptr, len)));
      },
      renderBody(evaluated = false, mode: "static" | "hosted" | "standalone" = "static") {
        live();
        return output(e.document_render_body(id, Number(evaluated) + (mode === "hosted" ? 2 : mode === "standalone" ? 4 : 0)));
      },
      close() {
        if (!closed) {
          e.close_document(id);
          closed = true;
        }
      }
    };
  }
  return {
    open,
    createHistory,
    initializationMs,
    memoryBytes: () => e.memory.buffer.byteLength,
    filterValid: (source: string) => Boolean(input(source, e.view_filter_valid)),
    formatSource(source: string, layout: Layout, range?: { start: number; end: number }) {
      if (range) requireIndexes(range.start, range.end);
      return output(
        input(source, (ptr, len) => (range ? e.format_semantic_range(ptr, len, layoutFlag(layout), range.start, range.end) : e.format_semantic(ptr, len, layoutFlag(layout))))
      );
    },
    externalRequests(source: string): string[] {
      return json(input(source, e.external_requests));
    },
    parseWorkbook(source: string, external: readonly WasmExternalInput[] = [], policy: ParsePolicy = {}) {
      if (external.length === 0 && !hasPolicy(policy)) return json<WorkbookAst>(input(source, e.parse_workbook));
      return json<WorkbookAst>(externalInput(source, external, policy, e.parse_workbook_external));
    },
    parseDocument(source: string, external: readonly WasmExternalInput[] = [], policy: ParsePolicy = {}) {
      if (external.length === 0 && !hasPolicy(policy)) return json<ParsedCelloDocument>(input(source, e.parse_native_document));
      return json<ParsedCelloDocument>(externalInput(source, external, policy, e.parse_document_external));
    }
  };
}
export type WasmHost = Awaited<ReturnType<typeof createWasmHost>>;
export type WasmDocument = ReturnType<WasmHost["open"]>;
export type WasmHistory = ReturnType<WasmHost["createHistory"]>;
