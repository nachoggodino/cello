import { useLayoutEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { readTableViewRows } from "../../../core/src/renderer/table-view-rows.js";
import type { TableViewProjection } from "../../../core/src/shared/table-view-engine.js";
import type { SheetView, ViewColumnRule } from "../../../core/src/shared/types.js";
import { columnLetter } from "../../../core/src/shared/utils.js";
import { getInitialSheetTableViewState } from "../../../editor-core/src/table-view-state.js";
import type { SheetTableViewState } from "../../../editor-core/src/model.js";
import { ColumnViewButton } from "./tableViews.js";
import { EditorIcon } from "../icons.js";
import { defaultLabels } from "../labels.js";
import { updateColumnViewRules } from "../table-view-selection.js";

interface PreviewToolbarProps {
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

export function PreviewToolbar({ document, activeSheet, tableViews, onSheetChange, onViewChange, projectSheet, filterValid }: PreviewToolbarProps) {
  const sheets = useMemo(() => readPreviewSheets(document), [document]);
  const active = sheets.find((sheet) => sheet.name === activeSheet) ?? sheets[0];
  useLayoutEffect(() => {
    for (const sheet of sheets) sheet.element.classList.toggle("active", sheet === active);
  }, [active, sheets]);
  if (!active) return null;
  const state = tableViews[active.name] ?? getInitialSheetTableViewState(active.views);
  return (
    <div className="celloPreviewToolbar">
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
  const enabled = state.enabled && !sheet.disabled && sheet.headers.length > 0;
  const disabledReason = sheet.disabled ? defaultLabels.verticalMergeViewWarning : sheet.headers.length === 0 ? "Filtering is unavailable for this sheet." : undefined;
  const projection = useMemo(() => projectSheet?.(sheet.index, enabled ? state.columns : []), [enabled, sheet, state.columns, projectSheet]);
  useLayoutEffect(() => {
    if (!sheet.disabled && projection) sheet.table.apply(projection);
  }, [projection, sheet]);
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
        <>
          <PreviewColumnFilters
            sheet={sheet}
            rules={state.columns}
            filterValid={filterValid}
            onChange={(columns) => {
              onChange({ enabled: true, columns });
            }}
          />
        </>
      )}
      <ClearPreviewFilters
        disabled={!enabled}
        onClear={() => {
          onChange({ enabled: true, columns: [] });
        }}
      />
      <span className="cello-view-count" aria-live="polite" title={enabled ? `${sheet.table.total - (projection?.hiddenRowCount ?? 0)} of ${sheet.table.total} rows` : `${sheet.table.total} rows`}>
        {enabled ? `${sheet.table.total - (projection?.hiddenRowCount ?? 0)} of ${sheet.table.total} rows` : `${sheet.table.total} rows`}
      </span>
    </>
  );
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

const columnFilterStyles = `
  .celloVisualColumnFilter { display:inline-flex; vertical-align:middle; align-items:center; justify-content:center; margin-left:4px; padding:2px; border:1px solid #d1d5db; border-radius:4px; background:transparent; color:inherit; cursor:pointer; }
  .celloVisualColumnFilter svg { width:12px; height:12px; }
  .celloVisualColumnFilter.active { color:#e7662f; border-color:#e7662f; }
  .celloVisualFilterPopover { position:fixed; z-index:40; display:grid; gap:8px; box-sizing:border-box; width:min(260px,calc(100vw - 24px)); max-height:calc(100vh - 16px); overflow:auto; padding:10px; border:1px solid #d1d5db; border-radius:6px; color:#111827; background:#fff; box-shadow:0 6px 8px rgba(17,24,39,.14); font:12px system-ui,sans-serif; }
  .celloVisualFilterPopover label { display:grid; gap:5px; font-weight:600; }
  .celloVisualFilterPopover input { box-sizing:border-box; width:100%; min-height:34px; padding:6px 8px; border:1px solid #d1d5db; border-radius:4px; }
  .celloVisualFilterSort { display:flex; gap:5px; }
  .celloVisualFilterSort button { flex:1; min-height:30px; border:1px solid #d1d5db; border-radius:4px; background:#fff; cursor:pointer; font:inherit; }
  .celloVisualFilterSort button.active { border-color:#e7662f; color:#a93f1e; background:#fff7ed; }
  .celloVisualFilterError { color:#a93f1e; }
  .celloVisualFilterPopover :is(button,input):focus-visible, .celloVisualColumnFilter:focus-visible { outline:2px solid #e7662f; outline-offset:2px; }
`;

function PreviewColumnFilters({
  sheet,
  rules,
  filterValid,
  onChange
}: {
  sheet: PreviewSheet;
  rules: readonly ViewColumnRule[];
  filterValid: PreviewToolbarProps["filterValid"];
  onChange: (rules: ViewColumnRule[]) => void;
}) {
  return (
    <>
      {createPortal(<style>{columnFilterStyles}</style>, sheet.element.ownerDocument.head)}
      {sheet.headers.map((header, index) =>
        createPortal(
          <ColumnViewButton
            colIndex={index}
            columnLabel={columnLetter(index + 1)}
            enabled
            labels={defaultLabels}
            portalDocument={sheet.element.ownerDocument}
            rule={rules[index]}
            filterValid={filterValid}
            onChange={(rule) => {
              onChange(updateColumnViewRules(rules, index, rule));
            }}
          />,
          header,
          index.toString()
        )
      )}
    </>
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
