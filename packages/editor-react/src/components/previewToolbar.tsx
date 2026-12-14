import { useLayoutEffect, useMemo, useState } from "react";
import { readTableViewRows } from "../../../core/src/renderer/table-view-rows.js";
import { parseViewFilter, projectTableView } from "../../../core/src/shared/table-view-engine.js";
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
}

interface PreviewSheet {
  name: string;
  index: number;
  element: HTMLElement;
  table: ReturnType<typeof readTableViewRows>;
  columns: number;
  disabled: boolean;
  native: boolean;
  views: SheetView[];
}

export function PreviewToolbar({ document, activeSheet, onSheetChange, projectSheet }: PreviewToolbarProps) {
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
      {sheets.length > 1 ? (
        <label>
          Sheet
          <select
            aria-label="Preview sheet"
            value={active.name}
            onChange={(event) => {
              onSheetChange(event.target.value);
            }}
          >
            {sheets.map((sheet) => (
              <option key={sheet.name}>{sheet.name}</option>
            ))}
          </select>
        </label>
      ) : null}
      <PreviewFilters
        key={active.name}
        sheet={active}
        state={state}
        {...(projectSheet ? { projectSheet } : {})}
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
        native: element.parentElement?.hasAttribute("data-cello-preview-revision") ?? false,
        views: element.dataset.views ? (JSON.parse(element.dataset.views) as SheetView[]) : []
      }
    ];
  });
}

function PreviewFilters({ sheet, state, onChange, projectSheet }: { sheet: PreviewSheet; state: SheetTableViewState; onChange: (state: SheetTableViewState) => void; projectSheet?: PreviewToolbarProps["projectSheet"] }) {
  const enabled = state.enabled && !sheet.disabled;
  const projection = useMemo(() => {
    const rules = enabled ? state.columns : [];
    return projectSheet?.(sheet.index, rules) ?? (sheet.native ? undefined : projectTableView(sheet.table.rows, rules));
  }, [enabled, sheet, state.columns, projectSheet]);
  useLayoutEffect(() => {
    if (!sheet.disabled && projection) sheet.table.apply(projection);
  }, [projection, sheet]);

  return (
    <>
      <button
        type="button"
        aria-pressed={enabled}
        disabled={sheet.disabled || !sheet.columns}
        onClick={() => {
          onChange({ ...state, enabled: !state.enabled });
        }}
      >
        Filter &amp; sort
      </button>
      {sheet.views.length ? <PreviewSavedViews sheet={sheet} selected={state.selectedSavedView ?? ""} onChange={onChange} /> : null}
      {enabled ? (
        <PreviewColumnRules
          columns={sheet.columns}
          rules={state.columns}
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

function PreviewColumnRules({ columns, rules, onChange }: { columns: number; rules: readonly ViewColumnRule[]; onChange: (rules: ViewColumnRule[]) => void }) {
  const [index, setIndex] = useState(0);
  const rule = rules[index];
  const label = columnLetter(index + 1);
  const invalid = Boolean(rule?.filter?.trim() && !parseViewFilter(rule.filter));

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
      <button
        type="button"
        onClick={() => {
          onChange([]);
        }}
      >
        Clear filters
      </button>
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
