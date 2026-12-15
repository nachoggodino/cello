import { useLayoutEffect, useMemo, useState } from "react";
import { readTableViewRows } from "../../../core/src/renderer/table-view-rows.js";
import type { TableViewProjection } from "../../../core/src/shared/table-view-engine.js";
import type { SheetView, ViewColumnRule, ViewSortDirection } from "../../../core/src/shared/types.js";
import { columnLetter } from "../../../core/src/shared/utils.js";
import { getInitialSheetTableViewState } from "../../../editor-core/src/table-view-state.js";
import type { SheetTableViewState } from "../../../editor-core/src/model.js";

interface PreviewToolbarProps {
  document: Document;
  activeSheet: string;
  onSheetChange: (name: string) => void;
  projectSheet?: (sheet: number, rules: readonly ViewColumnRule[]) => TableViewProjection | undefined;
  filterValid: (source: string) => boolean;
}

interface PreviewSheet {
  name: string;
  index: number;
  element: HTMLElement;
  table: ReturnType<typeof readTableViewRows>;
  columns: number;
  disabled: boolean;
  views: SheetView[];
}

export function PreviewToolbar({ document, activeSheet, onSheetChange, projectSheet, filterValid }: PreviewToolbarProps) {
  const sheets = useMemo(() => readPreviewSheets(document), [document]);
  const active = sheets.find((sheet) => sheet.name === activeSheet) ?? sheets[0];
  const [stored, setStored] = useState<{ document: Document; views: Map<string, SheetTableViewState> }>();

  useLayoutEffect(() => {
    for (const sheet of sheets) sheet.element.classList.toggle("active", sheet === active);
  }, [active, sheets]);

  if (!active) return null;
  const views = stored?.document === document ? stored.views : undefined;
  const state = views?.get(active.name) ?? getInitialSheetTableViewState(active.views);
  return (
    <div className="celloPreviewToolbar" role="group" aria-label="Preview controls">
      {sheets.length > 1 ? <PreviewSheetPicker sheets={sheets} active={active.name} onChange={onSheetChange} /> : null}
      <PreviewFilters
        key={active.name}
        sheet={active}
        state={state}
        {...(projectSheet ? { projectSheet } : {})}
        filterValid={filterValid}
        onChange={(next) => {
          setStored({ document, views: new Map(views).set(active.name, next) });
        }}
      />
    </div>
  );
}

function readPreviewSheets(document: Document): PreviewSheet[] {
  const elements = document.querySelectorAll<HTMLElement>(".cello-workbook[data-cello-host-views] > .cello-sheet");
  return Array.from(elements).flatMap((element, index) => {
    const name = element.dataset.sheet;
    const table = element.querySelector("table");
    const body = table?.tBodies.item(0);
    if (!name || !body) return [];
    return [
      {
        name,
        index,
        element,
        table: readTableViewRows(body),
        columns: (table?.tHead?.rows[0]?.cells.length ?? 1) - 1,
        disabled: Boolean(body.querySelector("[rowspan]")),
        views: element.dataset.views ? (JSON.parse(element.dataset.views) as SheetView[]) : []
      }
    ];
  });
}

interface PreviewFiltersProps {
  sheet: PreviewSheet;
  state: SheetTableViewState;
  onChange: (state: SheetTableViewState) => void;
  projectSheet?: PreviewToolbarProps["projectSheet"];
  filterValid: PreviewToolbarProps["filterValid"];
}

function PreviewFilters({
  sheet,
  state,
  onChange,
  projectSheet,
  filterValid
}: PreviewFiltersProps) {
  const enabled = state.enabled && !sheet.disabled;
  const projection = useMemo(() => {
    const rules = enabled ? state.columns : [];
    return projectSheet?.(sheet.index, rules);
  }, [enabled, sheet, state.columns, projectSheet]);
  useLayoutEffect(() => {
    if (!sheet.disabled && projection) sheet.table.apply(projection);
  }, [projection, sheet]);

  return (
    <>
      <PreviewFilterToggle
        enabled={enabled}
        disabled={sheet.disabled || !sheet.columns}
        onToggle={() => {
          onChange({ ...state, enabled: !state.enabled });
        }}
      />
      {sheet.views.length ? <PreviewSavedViews sheet={sheet} selected={state.selectedSavedView ?? ""} onChange={onChange} /> : null}
      {enabled ? (
        <PreviewColumnRules
          columns={sheet.columns}
          rules={state.columns}
          filterValid={filterValid}
          onChange={(columns) => {
            onChange({ enabled: true, columns });
          }}
        />
      ) : null}
      <span className="cello-view-count" aria-live="polite">
        {enabled ? `${sheet.table.total - (projection?.hiddenRowCount ?? 0)} of ${sheet.table.total} rows` : `${sheet.table.total} rows`}
      </span>
      {sheet.disabled ? <span>Filters unavailable: vertical merges</span> : null}
    </>
  );
}

function PreviewSavedViews({ sheet, selected, onChange }: { sheet: PreviewSheet; selected: string; onChange: (state: SheetTableViewState) => void }) {
  return (
    <label>
      View
      <select
        aria-label="Saved view"
        disabled={sheet.disabled}
        value={selected}
        onChange={(event) => {
          const view = sheet.views.find((candidate) => candidate.name === event.target.value);
          onChange(view ? { enabled: true, columns: view.columns, selectedSavedView: view.name } : { enabled: false, columns: [] });
        }}
      >
        <option value="">All rows</option>
        {sheet.views.map((view) => (
          <option key={view.name}>{view.name}</option>
        ))}
      </select>
    </label>
  );
}

interface PreviewColumnRulesProps {
  columns: number;
  rules: readonly ViewColumnRule[];
  onChange: (rules: ViewColumnRule[]) => void;
  filterValid: (source: string) => boolean;
}

function PreviewColumnRules({
  columns,
  rules,
  onChange,
  filterValid
}: PreviewColumnRulesProps) {
  const [index, setIndex] = useState(0);
  const rule = rules[index];
  const label = columnLetter(index + 1);
  const invalid = Boolean(rule?.filter?.trim() && !filterValid(rule.filter));

  return (
    <>
      <PreviewColumnPicker columns={columns} index={index} onChange={setIndex} />
      <PreviewFilterInput
        label={label}
        invalid={invalid}
        value={rule?.filter ?? ""}
        onChange={(value) => {
          onChange(replacePreviewRule(rules, index, value ? { ...rule, filter: value } : rule?.sort ? { sort: rule.sort } : {}));
        }}
      />
      <PreviewSortControl
        label={label}
        sort={rule?.sort ?? ""}
        onSort={(sort) => {
          const next = rule?.filter ? { filter: rule.filter } : {};
          onChange(replacePreviewRule(rules, index, sort ? { ...next, sort } : next));
        }}
      />
      <ClearPreviewFilters
        onClear={() => {
          onChange([]);
        }}
      />
    </>
  );
}

function PreviewColumnPicker({ columns, index, onChange }: { columns: number; index: number; onChange: (index: number) => void }) {
  return (
    <label>
      Column
      <select
        aria-label="Column"
        value={index}
        onChange={(event) => {
          onChange(Number(event.target.value));
        }}
      >
        {Array.from({ length: columns }, (_, column) => (
          <option key={column} value={column}>
            {columnLetter(column + 1)}
          </option>
        ))}
      </select>
    </label>
  );
}

function PreviewFilterInput({ label, invalid, value, onChange }: { label: string; invalid: boolean; value: string; onChange: (value: string) => void }) {
  return (
    <label>
      Filter
      <input
        aria-label={`Filter column ${label}`}
        aria-invalid={invalid}
        value={value}
        placeholder="Contains, =exact, >100"
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </label>
  );
}

function PreviewSortControl({ label, sort, onSort }: { label: string; sort: ViewSortDirection | ""; onSort: (sort: ViewSortDirection | "") => void }) {
  return (
    <label>
      Sort
      <select
        aria-label={`Sort column ${label}`}
        value={sort}
        onChange={(event) => {
          const next = event.target.value;
          onSort(next === "asc" || next === "desc" ? next : "");
        }}
      >
        <option value="">No sort</option>
        <option value="asc">A–Z</option>
        <option value="desc">Z–A</option>
      </select>
    </label>
  );
}

function replacePreviewRule(rules: readonly ViewColumnRule[], index: number, rule: ViewColumnRule): ViewColumnRule[] {
  const next = Array.from({ length: Math.max(rules.length, index + 1) }, (_, column) =>
    rule.sort ? (rules[column]?.filter ? { filter: rules[column].filter } : {}) : (rules[column] ?? {})
  );
  next[index] = rule;
  return next;
}

function PreviewSheetPicker({ sheets, active, onChange }: { sheets: PreviewSheet[]; active: string; onChange: (name: string) => void }) {
  return (
    <label>
      Sheet
      <select
        aria-label="Preview sheet"
        value={active}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      >
        {sheets.map((sheet) => (
          <option key={sheet.name}>{sheet.name}</option>
        ))}
      </select>
    </label>
  );
}

function PreviewFilterToggle({ enabled, disabled, onToggle }: { enabled: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <button type="button" aria-pressed={enabled} disabled={disabled} onClick={onToggle}>
      Filter &amp; sort
    </button>
  );
}

function ClearPreviewFilters({ onClear }: { onClear: () => void }) {
  return (
    <button type="button" onClick={onClear}>
      Clear filters
    </button>
  );
}
