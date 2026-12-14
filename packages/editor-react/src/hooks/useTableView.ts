import { useMemo, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { hasEditorVerticalMerges, projectEditorSheetView, reconcileSheetTableViewState } from "../../../editor-core/src/internal.js";
import type { EditorSheet, SheetTableViewState, ViewColumnRule } from "../../../editor-core/src/internal.js";
import { createCellSelection } from "../selection.js";
import type { GridSelection } from "../selection.js";
import type { ProjectEditorView } from "../../../editor-core/src/execute-command.js";
import { reconcileSelectionWithDisplayedRows, withoutViewRuleKey } from "../table-view-selection.js";

interface TableViewOptions {
  activeSheet: EditorSheet;
  source: string;
  native: boolean;
  projectView: ProjectEditorView | undefined;
  activeSheetIndex: number;
  computedValues: Parameters<typeof projectEditorSheetView>[3];
  visibleRowCount: number;
  selection: GridSelection;
  providedTableViewState: SheetTableViewState | undefined;
  onTableViewStateChange: ((state: SheetTableViewState) => void) | undefined;
  setSelection: Dispatch<SetStateAction<GridSelection>>;
  clearEditingDraft: () => void;
}

export function useTableView(options: TableViewOptions) {
  const { activeSheet, activeSheetIndex, computedValues, visibleRowCount, selection, providedTableViewState, source, projectView } = options;
  const [localTableViews, setLocalTableViews] = useState<Record<string, SheetTableViewState>>({});
  const storedTableViewState = providedTableViewState ?? (Object.hasOwn(localTableViews, activeSheet.name) ? localTableViews[activeSheet.name] : undefined);
  const tableViewState = useMemo(() => reconcileSheetTableViewState(activeSheet.views, storedTableViewState), [activeSheet.views, storedTableViewState]);
  const tableViewDisabled = hasEditorVerticalMerges(activeSheet);
  const tableViewEnabled = tableViewState.enabled && !tableViewDisabled;
  const tableProjection = useMemo(
    () =>
      tableViewEnabled
        ? projectView?.(source, activeSheetIndex, tableViewState.columns, computedValues)
          ?? (options.native ? undefined : projectEditorSheetView(activeSheet, activeSheetIndex, tableViewState.columns, computedValues))
          ?? identityProjection(visibleRowCount)
        : identityProjection(visibleRowCount),
    [activeSheet, activeSheetIndex, computedValues, tableViewEnabled, tableViewState.columns, visibleRowCount, source, projectView, options.native]
  );
  const displayedRowIndices = tableProjection.visibleRowIndices;
  const resolvedSelection = reconcileSelectionWithDisplayedRows(selection, displayedRowIndices, activeSheet);
  const updateTableViewState = (state: SheetTableViewState) => {
    updateSelectionForView(options, state, tableViewDisabled, resolvedSelection);
    if (options.onTableViewStateChange) options.onTableViewStateChange(state);
    else setLocalTableViews((current) => ({ ...current, [activeSheet.name]: state }));
  };
  const updateColumnViewRule = (colIndex: number, rule: ViewColumnRule) => {
    updateTableViewState({ enabled: true, columns: updateColumns(tableViewState.columns, colIndex, rule) });
  };
  const selectSavedView = (name: string) => {
    updateTableViewState(savedViewState(activeSheet, tableViewState, name));
  };
  return {
    tableViewState,
    tableViewDisabled,
    tableViewEnabled,
    tableProjection,
    displayedRowIndices,
    resolvedSelection,
    updateTableViewState,
    updateColumnViewRule,
    selectSavedView
  };
}

function identityProjection(count:number) {
  return { visibleRowIndices: Array.from({ length: count }, (_, index) => index), hiddenRowCount: 0 };
}

function updateSelectionForView(options: TableViewOptions, state: SheetTableViewState, disabled: boolean, selection: GridSelection): void {
  if (!state.enabled || disabled) return;
  const { activeSheet, activeSheetIndex, computedValues, setSelection, clearEditingDraft } = options;
  const nextProjection = options.projectView?.(options.source, activeSheetIndex, state.columns, computedValues)
    ?? (options.native ? undefined : projectEditorSheetView(activeSheet, activeSheetIndex, state.columns, computedValues));
  if (nextProjection && !nextProjection.visibleRowIndices.includes(selection.active.rowIndex) && nextProjection.visibleRowIndices.length > 0) {
    const rowIndex = nextProjection.visibleRowIndices.find((index) => activeSheet.rows[index]?.kind === "data") ?? nextProjection.visibleRowIndices[0] ?? 0;
    setSelection(createCellSelection({ ...selection.active, rowIndex }));
    clearEditingDraft();
  }
}

function updateColumns(current: readonly ViewColumnRule[], colIndex: number, rule: ViewColumnRule): ViewColumnRule[] {
  const columns = current.map((candidate) => (rule.sort ? withoutViewRuleKey(candidate, "sort") : { ...candidate }));
  while (columns.length <= colIndex) columns.push({});
  columns[colIndex] = rule;
  return columns;
}

function savedViewState(sheet: EditorSheet, current: SheetTableViewState, name: string): SheetTableViewState {
  const view = sheet.views.find((candidate) => candidate.name === name);
  return view
    ? { enabled: true, columns: view.columns.map((rule) => ({ ...rule })), selectedSavedView: view.name }
    : { enabled: false, columns: current.columns.map((rule) => ({ ...rule })) };
}
