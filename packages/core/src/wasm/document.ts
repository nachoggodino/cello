import type { DocumentSummary, ParsedCelloDocument, VisualRowNode, VisualMetadata, ViewColumnRule, WorkbookAst } from "../shared/types.js";
import type { TableViewProjection } from "../shared/table-view-engine.js";
import type { CalculationDelta, CalculationInput } from "../evaluator/calculation.js";
import { requireIndexes, MAX_INDEX, layoutFlag, historyMode } from "./abi.js";
import type { Layout, HistoryMode, WasmCellEdit, WasmComputedCell, WasmTransport } from "./abi.js";

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
export class WasmDocument {
  private get e() { return this.transport.e; }
  constructor(private readonly transport: WasmTransport, private readonly id: number) {}
  private closed = false;
  private live(): void {
      if (this.closed) throw new Error("closed document");
    }
  get revision(): number {
      this.live();
      const value = Number(this.e.document_revision(this.id));
      requireIndexes(value);
      return value;
    }
  private mutate(fn: (...args: number[]) => number, ...args: number[]): boolean {
      this.live();
      requireIndexes(...args);
      return Boolean(fn(this.id, ...args));
    }
  private mutateText(fn: (...args: number[]) => number, value: string, args: number[], tail: number[] = []): boolean {
      this.live();
      requireIndexes(...args, ...tail);
      return Boolean(this.transport.input(value, (ptr, len) => fn(this.id, ...args, ptr, len, ...tail)));
    }
  private cachedSort = "";
  project(sheet: number, rules: readonly ViewColumnRule[]): TableViewProjection {
      this.live();
      requireIndexes(sheet);
      return this.transport.json(this.transport.input(JSON.stringify(rules), (ptr, len) => this.e.document_project(this.id, sheet, ptr, len))) as TableViewProjection;
    }
  projectCollated(sheet: number, rules: readonly ViewColumnRule[], evaluated = false): TableViewProjection {
      this.live();
      requireIndexes(sheet);
      const col = rules.findIndex((rule) => rule.sort);
      if (col < 0) return evaluated ? this.projectEvaluated(sheet, rules) : this.project(sheet, rules);
      const rev = this.revision;
      const key = `${rev}:${sheet}:${col}:${String(evaluated)}`;
      let ranks: Record<string, number> | null = null;
      if (this.cachedSort !== key) {
        const keys = (this.transport.json(this.e.document_sort_keys(this.id, sheet, col, Number(evaluated))) as string[]);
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
      const result = (this.transport.json(this.transport.input(JSON.stringify({ rules, ranks, evaluated }), (ptr, len) => this.e.document_project_collated(this.id, sheet, rev, ptr, len))) as TableViewProjection);
      this.cachedSort = key;
      return result;
    }

      get parsedBlocks() {
        this.live();
        return Number(this.e.document_parsed_blocks(this.id));
      }
      historyBytes() {
        this.live();
        return Number(this.e.document_history_bytes(this.id));
      }
      historyDepth(mode: HistoryMode) {
        this.live();
        const value = this.e.document_history_depth(this.id, historyMode(mode));
        if (value === -1n || value === 0xffffffffffffffffn) throw new Error("invalid history");
        return { undoDepth: Number(value & 0xffffffffn), redoDepth: Number((value >> 32n) & 0xffffffffn) };
      }
      setHistoryLimit(limit: number) {
        return this.mutate(this.e.document_set_history_limit, limit);
      }
      detachHistory() {
        return this.mutate(this.e.document_detach_history);
      }
      source() {
        this.live();
        return this.transport.output(this.e.document_source(this.id));
      }
      workbook(expected = this.revision) {
        this.live();
        requireIndexes(expected);
        return (this.transport.json(this.e.document_workbook(this.id, expected)) as WorkbookAst);
      }
      summary(expected = this.revision) {
        this.live();
        requireIndexes(expected);
        return (this.transport.json(this.e.document_summary(this.id, expected)) as DocumentSummary);
      }
      calculationDelta(base: number, expected = this.revision) {
        this.live();
        requireIndexes(base, expected);
        if (expected !== this.revision) throw new Error("stale revision");
        const packed = this.e.document_calculation_delta(this.id, expected, base);
        return packed === 0n ? undefined : (this.transport.json(packed) as CalculationDelta);
      }
      calculation(expected = this.revision) {
        this.live();
        requireIndexes(expected);
        return (this.transport.json(this.e.document_calculation(this.id, expected)) as CalculationInput);
      }
      snapshot(expected = this.revision) {
        this.live();
        requireIndexes(expected);
        return (this.transport.json(this.e.document_snapshot(this.id, expected)) as ParsedCelloDocument);
      }
      visualMetadata(expected = this.revision) {
        this.live();
        requireIndexes(expected);
        return (this.transport.json(this.e.document_visual_metadata(this.id, expected)) as VisualMetadata);
      }
      window(sheet: number, start: number, count: number, expected = this.revision) {
        this.live();
        requireIndexes(sheet, start, count, expected);
        return (this.transport.json(this.e.document_window(this.id, expected, sheet, start, count)) as VisualRowNode[]);
      }
      replace(expected: number, source: string) {
        return this.mutateText(this.e.document_replace, source, [expected]);
      }
      setSource(expected: number, source: string, recording: "push" | "merge" = "push", group?: string) {
        this.live();
        requireIndexes(expected);
        const flags = (group === undefined ? 0 : 1) | (recording === "merge" ? 2 : 0);
        return Boolean(this.transport.input(source, (ptr, len) => this.transport.input(group ?? "", (groupPtr, groupLen) => this.e.document_set_source(this.id, expected, ptr, len, groupPtr, groupLen, flags))));
      }
      command(expected: number, command: unknown, layout: Layout = "compact") {
        this.live();
        requireIndexes(expected);
        return (this.transport.json(
          this.transport.input(JSON.stringify(command), (ptr, len) => this.e.document_command(this.id, expected, ptr, len, layoutFlag(layout)))
        ) as { ok: true } | { ok: false; reason: "invalid-command" | "unsupported-source-region"; message: string });
      }
      edit(expected: number, sheet: number, row: number, col: number, value: string, layout: Layout = "compact") {
        return this.mutateText(this.e.document_edit_scalar, value, [expected, sheet, row, col], [layoutFlag(layout)]);
      }
      editToken(expected: number, sheet: number, row: number, col: number, value: string, layout: Layout = "compact") {
        return this.mutateText(this.e.document_edit_token, value, [expected, sheet, row, col], [layoutFlag(layout)]);
      }
      batch(expected: number, edits: readonly WasmCellEdit[], layout: Layout = "compact", token = false) {
        this.live();
        requireIndexes(expected);
        if (edits.length > 10_000) throw new Error("invalid batch");
        const encoded = edits
          .map(({ sheet, row, col, replacement }) => {
            requireIndexes(sheet, row, col);
            if (typeof replacement !== "string" || /[\r\n]/.test(replacement)) throw new Error("invalid batch value");
            return [sheet, row, col, replacement].join("\t");
          })
          .join("\n");
        return this.mutateText(token ? this.e.document_edit_token_batch : this.e.document_edit_batch, encoded, [expected], [layoutFlag(layout)]);
      }
      editDefault(expected: number, sheet: number, col: number, value: string, layout: Layout = "compact") {
        return this.mutateText(this.e.document_edit_default, value, [expected, sheet, col], [layoutFlag(layout)]);
      }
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
        return this.mutateText(this.e.document_edit_header, JSON.stringify({ sheet, columns, op, key, value }), [expected], [layoutFlag(layout)]);
      }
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
        return this.mutateText(this.e.document_edit_modifiers, JSON.stringify({ addresses, rowScope, op, key, value }), [expected], [layoutFlag(layout)]);
      }
      editCell(expected: number, sheet: number, row: number, col: number, value: string, mode: "source" | "content" | "raw", layout: Layout = "compact") {
        return this.mutateText(this.e.document_edit_cell, value, [expected, sheet, row, col], [mode === "source" ? 0 : mode === "content" ? 1 : 2, layoutFlag(layout)]);
      }
      insertRow(expected: number, sheet: number, after?: number, layout: Layout = "compact") {
        return this.mutate(this.e.document_insert_row, expected, sheet, after ?? MAX_INDEX, layoutFlag(layout));
      }
      insertColumn(expected: number, sheet: number, after?: number, layout: Layout = "compact") {
        return this.mutate(this.e.document_insert_column, expected, sheet, after ?? MAX_INDEX, layoutFlag(layout));
      }
      appendSheet(expected: number, layout: Layout = "compact") {
        return this.mutate(this.e.document_append_sheet, expected, layoutFlag(layout));
      }
      removeSheet(expected: number, sheet: number, layout: Layout = "compact") {
        return this.mutate(this.e.document_remove_sheet, expected, sheet, layoutFlag(layout));
      }
      saveView(expected: number, sheet: number, name: string, columns: readonly { filter?: string; sort?: "asc" | "desc" }[], layout: Layout = "compact") {
        return this.mutateText(this.e.document_save_view, JSON.stringify({ name, columns }), [expected, sheet], [layoutFlag(layout)]);
      }
      setSheetLayout(expected: number, sheet: number, field: "columns" | "rows", enabled: boolean, layout: Layout = "compact") {
        return this.mutate(this.e.document_set_sheet_layout, expected, sheet, field === "columns" ? 0 : 1, Number(enabled), layoutFlag(layout));
      }
      renameSheet(expected: number, sheet: number, name: string, layout: Layout = "compact") {
        return this.mutateText(this.e.document_rename_sheet, name, [expected, sheet], [layoutFlag(layout)]);
      }
      undo(expected: number, mode: HistoryMode = "visual") {
        return this.mutate(this.e.document_undo, expected, historyMode(mode));
      }
      redo(expected: number, mode: HistoryMode = "visual") {
        return this.mutate(this.e.document_redo, expected, historyMode(mode));
      }
      setComputed(expected: number, values: readonly WasmComputedCell[]) {
        const accepted = this.mutateText(this.e.document_set_computed, JSON.stringify(values), [expected]);
        if (accepted) this.cachedSort = "";
        return accepted;
      }
      projectSaved(sheet: number, view: number) {
        this.live();
        requireIndexes(sheet, view);
        return (this.transport.json(this.e.document_project_saved(this.id, sheet, view)) as TableViewProjection);
      }
      projectSavedCollated(sheet: number, view: number) {
        this.live();
        requireIndexes(sheet, view);
        return this.projectCollated(sheet, (this.transport.json(this.e.document_saved_rules(this.id, sheet, view)) as ViewColumnRule[]));
      }
      projectEvaluated(sheet: number, rules: readonly ViewColumnRule[]) {
        this.live();
        requireIndexes(sheet);
        return (this.transport.json(this.transport.input(JSON.stringify(rules), (ptr, len) => this.e.document_project_evaluated(this.id, sheet, ptr, len))) as TableViewProjection);
      }
      renderBody(evaluated = false, mode: "static" | "hosted" | "standalone" = "static") {
        this.live();
        return this.transport.output(this.e.document_render_body(this.id, Number(evaluated) + (mode === "hosted" ? 2 : mode === "standalone" ? 4 : 0)));
      }
      close() {
        if (!this.closed) {
          this.e.close_document(this.id);
          this.closed = true;
        }
      }
}
