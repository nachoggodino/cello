import { useLayoutEffect, useMemo } from "react";
import { readTableViewRows } from "../../../core/src/renderer/table-view-rows.js";
import type { TableViewProjection } from "../../../core/src/shared/table-view-engine.js";
import type { SheetView, ViewColumnRule } from "../../../core/src/shared/types.js";
import { getInitialSheetTableViewState } from "../../../editor-core/src/table-view-state.js";
import type { SheetTableViewState } from "../../../editor-core/src/model.js";
import { PreviewColumnFilters } from "./previewColumnFilters.js";
import { EditorIcon } from "../icons.js";
import { defaultLabels } from "../labels.js";

interface PreviewToolbarProps {
  actions?: React.ReactNode;
  document: Document;
  activeSheet: string;
  tableViews: Readonly<Record<string, SheetTableViewState>>;
  onSheetChange: (name: string) => void;
  onViewChange: (name: string, state: SheetTableViewState) => void;
  projectSheet?: (sheet: number, rules: readonly ViewColumnRule[]) => TableViewProjection | undefined;
  filterValid: (source: string) => boolean;
}

interface PreviewSheet {
  name: string;
  index: number;
  element: HTMLElement;
  table: ReturnType<typeof readTableViewRows>;
  headers: HTMLTableCellElement[];
  disabled: boolean;
  views: SheetView[];
}

export function PreviewToolbar({ actions, document, activeSheet, tableViews, onSheetChange, onViewChange, projectSheet, filterValid }: PreviewToolbarProps) {
  const sheets = useMemo(() => readPreviewSheets(document), [document]);
  const active = sheets.find((sheet) => sheet.name === activeSheet) ?? sheets[0];
  useLayoutEffect(() => {
    for (const sheet of sheets) sheet.element.classList.toggle("active", sheet === active);
  }, [active, sheets]);
  if (!active) return <>{actions}</>;
  const state = tableViews[active.name] ?? getInitialSheetTableViewState(active.views);
  return (
    <div className="celloPreviewToolbar">
      <div className="celloPreviewTopRow">
        <div className="celloPreviewFilterControls" role="group" aria-label="Preview controls">
          <PreviewFilters
            key={active.name}
            sheet={active}
            state={state}
            {...(projectSheet ? { projectSheet } : {})}
            filterValid={filterValid}
            onChange={(next) => {
              onViewChange(active.name, next);
            }}
          />
        </div>
        {actions}
      </div>
      {sheets.length > 1 && <PreviewSheetTabs sheets={sheets} active={active.name} onChange={onSheetChange} />}
    </div>
  );
}

function readPreviewSheets(document: Document): PreviewSheet[] {
  return Array.from(document.querySelectorAll<HTMLElement>(".cello-workbook[data-cello-host-views] > .cello-sheet")).flatMap((element, index) => {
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
        headers: Array.from(table?.querySelectorAll<HTMLTableCellElement>("thead .cello-column-index") ?? []),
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

function PreviewFilters({ sheet, state, onChange, projectSheet, filterValid }: PreviewFiltersProps) {
  const disabledReason = filterDisabledReason(sheet);
  const enabled = state.enabled && !disabledReason;
  const projection = useMemo(() => projectSheet?.(sheet.index, enabled ? state.columns : []), [enabled, sheet, state.columns, projectSheet]);
  useLayoutEffect(() => {
    if (!sheet.disabled && projection) sheet.table.apply(projection);
  }, [projection, sheet]);
  const count = enabled ? `${sheet.table.total - (projection?.hiddenRowCount ?? 0)} of ${sheet.table.total} rows` : `${sheet.table.total} rows`;
  return (
    <>
      <PreviewToggle
        enabled={enabled}
        disabledReason={disabledReason}
        onToggle={() => {
          onChange({ ...state, enabled: !state.enabled });
        }}
      />
      <PreviewSavedViews sheet={sheet} selected={enabled ? (state.selectedSavedView ?? "") : ""} onChange={onChange} />
      {enabled && (
        <PreviewColumnFilters
          headers={sheet.headers}
          rules={state.columns}
          filterValid={filterValid}
          onChange={(columns) => {
            onChange({ enabled: true, columns });
          }}
        />
      )}
      <ClearPreviewFilters
        disabled={!enabled}
        onClear={() => {
          onChange({ enabled: true, columns: [] });
        }}
      />
      <span className="cello-view-count" aria-live="polite" title={count}>
        {count}
      </span>
    </>
  );
}

function filterDisabledReason(sheet: PreviewSheet): string | undefined {
  if (sheet.disabled) return defaultLabels.verticalMergeViewWarning;
  return sheet.headers.length === 0 ? "Filtering is unavailable for this sheet." : undefined;
}

function PreviewToggle({ enabled, disabledReason, onToggle }: { enabled: boolean; disabledReason: string | undefined; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="celloVisualIconButton"
      aria-label="Filter & sort"
      title={disabledReason ?? "Filter & sort"}
      aria-pressed={enabled}
      aria-disabled={Boolean(disabledReason)}
      onClick={() => {
        if (!disabledReason) onToggle();
      }}
    >
      <EditorIcon name="filter" />
    </button>
  );
}

function ClearPreviewFilters({ disabled, onClear }: { disabled: boolean; onClear: () => void }) {
  return (
    <button type="button" className="celloVisualIconButton" aria-label="Clear filters" title="Clear filters" disabled={disabled} onClick={onClear}>
      <EditorIcon name="clear" />
    </button>
  );
}

function PreviewSavedViews({ sheet, selected, onChange }: { sheet: PreviewSheet; selected: string; onChange: (state: SheetTableViewState) => void }) {
  return (
    <label className="celloPreviewSavedView">
      View
      <select
        aria-label="Saved view"
        title="Saved view"
        disabled={sheet.disabled || !sheet.headers.length}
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

function PreviewSheetTabs({ sheets, active, onChange }: { sheets: PreviewSheet[]; active: string; onChange: (name: string) => void }) {
  return (
    <div className="celloPreviewSheetTabs" role="tablist" aria-label="Preview sheets" aria-orientation="horizontal">
      {sheets.map((sheet) => (
        <button
          key={sheet.name}
          type="button"
          role="tab"
          aria-selected={sheet.name === active}
          title={sheet.name}
          onClick={() => {
            onChange(sheet.name);
          }}
        >
          {sheet.name}
        </button>
      ))}
    </div>
  );
}
