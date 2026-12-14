import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type KeyboardEvent as ReactKeyboardEvent
} from "react";
import {
  composeCellSource,
  evaluateEditorWorkbookAst,
  evaluateSemanticWorkbook,
  createEditorDocument,
  DEFAULT_SHEET_NAME,
  getCellAddressKey,
  getCellAt,
  getCellContentText,
  getCellHeadingPrefix,
  getCellModifierSourceText,
  getColumnWidthValue,
  getColumnName,
  getDefaultCellAt,
  getInheritedModifierGroups,
  getRowHeightValue,
  getScopedColorValue,
  getScopedToneValue,
  getSelectedCell,
  getVisibleColumnCount,
  getVisibleRowCount,
  getVisualCellSpan,
  hasScopedModifier,
  getVisualColumnWidth,
  isRowWrap,
  parseClipboardMatrix
} from "../../editor-core/src/internal.js";
import type {
  CellAddress,
  ColorModifierKey,
  ComputedCellValues,
  CreateEditorWorkbookOptions,
  EditorCommandResult,
  EditorCommandTarget,
  EditorDocument,
  EditorDocumentCommand,
  EditorSheet,
  SheetTableViewState,
  TextTone,
  ToggleModifierKey
} from "../../editor-core/src/internal.js";
import { EditorToolbarRows } from "./components/editorToolbar.js";
import type { EditorToolbarActions, EditorToolbarModel } from "./components/editorToolbar.js";
import { VisualConfigurationScaffold, VisualDataRows } from "./components/gridRows.js";
import type { EditingDraft } from "./components/gridRows.js";
import { SheetTabs } from "./components/sheetTabs.js";
import { TableViewBar } from "./components/tableViews.js";
import { VisualColumnHeaders, VisualEmptySheet, VisualFitMeasure } from "./components/visualColumnHeaders.js";
import { getCommonValue, getSelectionModifierSources } from "./derivedSelection.js";
import { formatMeasuredWidth, useFitMeasureEntries, useMeasuredFitColumnWidths } from "./fitColumns.js";
import { useComputedValues } from "./hooks/useComputedValues.js";
import { useVisualCommandController } from "./hooks/useVisualCommandController.js";
import type { VisualHistoryController } from "./hooks/useVisualCommandController.js";
import { useEditorSession } from "./useEditorSession.js";
import { clampAddress, moveAddress, scrollSelectionNearEdge } from "./interactions/grid.js";
import type { MoveDirection } from "./interactions/grid.js";
import { handleGridKeyDown as handleGridKeyboardEvent } from "./interactions/keyboard.js";
import {
  addressesContainMergedCells,
  createCellSelection,
  expandRangeForMergedCells,
  formatSelectionLabel,
  getMergeOwnerAddress,
  getSelectionRange,
  isPasteCompatibleWithMergedCells,
  resolveModifierScope,
  shiftSelectionRows
} from "./selection.js";
import type { GridSelection } from "./selection.js";
import { defaultLabels } from "./labels.js";
import { setHeadingPrefix, toggleWrappedText } from "./inline-formatting.js";
import { useTableView } from "./hooks/useTableView.js";
import {
  getSelectedViewRowIndices,
  getActiveGridCellId,
  getViewRangeAddresses,
  copyViewRangeAsTsv,
  createVisibleClearCommand,
  createVisiblePasteCommand,
  isVisiblePasteCompatibleWithMergedCells,
  visiblePasteFits,
  getViewCommandTarget,
  getViewSelectionAvailability
} from "./table-view-selection.js";
import type { CelloVisualEditorProps, ControlledCelloVisualEditorProps, SessionCelloVisualEditorProps } from "./types.js";

export type { CelloVisualEditorLabels, CelloVisualEditorProps, ControlledCelloVisualEditorProps, SessionCelloVisualEditorProps } from "./types.js";

const defaultTextColor = "#1f1e1b";
const defaultFillColor = "#fffaf4";
const defaultColumnWidthPlaceholder = "normal";
const fallbackSheet: EditorSheet = { name: DEFAULT_SHEET_NAME, format: { kind: "cello" }, layout: {}, rows: [], defaults: [], views: [] };
const inlineStrikeMarker = "~~";

type GridMode = "navigate" | "edit";
import type { ProjectEditorView } from "../../editor-core/src/execute-command.js";

interface InternalCelloVisualEditorProps extends ControlledCelloVisualEditorProps {
  document?: EditorDocument;
  getSemanticEvaluation?: (source: string) => Promise<ComputedCellValues> | undefined;
  projectView?: ProjectEditorView;
  executeCommand?: (command: EditorDocumentCommand) => EditorCommandResult;
  historyController?: VisualHistoryController;
  tableViewState?: SheetTableViewState;
  onTableViewStateChange?: (state: SheetTableViewState) => void;
}

const ignoreSourceChange = () => undefined;

export function CelloVisualEditor(props: CelloVisualEditorProps) {
  /** Source-preserving spreadsheet grid that can be controlled directly or by a shared editor session. */
  return props.session ? <SessionCelloVisualEditor {...props} /> : <ControlledCelloVisualEditor {...props} />;
}

function SessionCelloVisualEditor({
  session,
  baseDir,
  className,
  labels,
  onActiveSheetChange,
  onRequestSourceView,
  onCommandFailure,
  onDiagnosticsChange,
  readExternalSource,
  strict
}: SessionCelloVisualEditorProps) {
  const snapshot = useEditorSession(session);
  const sessionOptions = session.getDocumentOptions();
  const getSemanticEvaluation = useCallback((source: string) => {
    if (source !== snapshot.source || baseDir !== undefined || readExternalSource !== undefined || strict === true) return undefined;
    const shared = session.getSemanticEvaluation?.(snapshot.revision, evaluateSemanticWorkbook);
    if (shared) return shared.then(result => result.values);
    const ast = session.getSemanticWorkbook?.(snapshot.revision);
    return ast ? evaluateEditorWorkbookAst(ast) : undefined;
  }, [session, snapshot.source, snapshot.revision, snapshot.document, baseDir, readExternalSource, strict]);
  const projectView: ProjectEditorView = useCallback((source, sheet, rules, computed) => {
    if (source !== snapshot.source || baseDir !== undefined || readExternalSource !== undefined || strict === true) return undefined;
    return session.projectView?.(source, sheet, rules, computed);
  }, [session, snapshot.source, snapshot.document, baseDir, readExternalSource, strict]);
  return (
    <ControlledCelloVisualEditor
      source={snapshot.source}
      onSourceChange={ignoreSourceChange}
      document={snapshot.document}
      getSemanticEvaluation={getSemanticEvaluation}
      projectView={projectView}
      executeCommand={(command) => session.execute(command)}
      activeSheetName={snapshot.activeSheetName}
      onActiveSheetChange={(sheetName) => {
        session.setActiveSheetName(sheetName);
        onActiveSheetChange?.(sheetName);
      }}
      sourceLayout={snapshot.sourceLayout}
      historyController={{
        undo: () => {
          session.undo("visual");
        },
        redo: () => {
          session.redo("visual");
        }
      }}
      tableViewState={snapshot.tableViews[snapshot.activeSheetName] ?? { enabled: false, columns: [] }}
      onTableViewStateChange={(state) => {
        session.setSheetTableViewState(snapshot.activeSheetName, state);
      }}
      {...((baseDir ?? sessionOptions.baseDir) === undefined ? {} : { baseDir: baseDir ?? sessionOptions.baseDir })}
      {...(className === undefined ? {} : { className })}
      {...(labels === undefined ? {} : { labels })}
      {...(onRequestSourceView === undefined ? {} : { onRequestSourceView })}
      {...(onCommandFailure === undefined ? {} : { onCommandFailure })}
      {...(onDiagnosticsChange === undefined ? {} : { onDiagnosticsChange })}
      {...((readExternalSource ?? sessionOptions.readExternalSource) === undefined ? {} : { readExternalSource: readExternalSource ?? sessionOptions.readExternalSource })}
      {...((strict ?? sessionOptions.strict) === undefined ? {} : { strict: strict ?? sessionOptions.strict })}
    />
  );
}

function ControlledCelloVisualEditor({
  source,
  onSourceChange,
  activeSheetName,
  baseDir,
  className,
  labels: labelOverrides,
  onActiveSheetChange,
  onRequestSourceView,
  onCommandFailure,
  onDiagnosticsChange,
  readExternalSource,
  sourceLayout,
  strict,
  document: providedDocument,
  getSemanticEvaluation,
  projectView,
  executeCommand,
  historyController,
  tableViewState: providedTableViewState,
  onTableViewStateChange
}: InternalCelloVisualEditorProps) {
  const labels = useMemo(() => ({ ...defaultLabels, ...labelOverrides }), [labelOverrides]);
  const workbookOptions = useMemo<CreateEditorWorkbookOptions>(
    () => ({
      ...(baseDir === undefined ? {} : { baseDir }),
      ...(readExternalSource ? { readExternalSource } : {}),
      ...(sourceLayout ? { sourceLayout } : {}),
      ...(strict === undefined ? {} : { strict })
    }),
    [baseDir, readExternalSource, sourceLayout, strict]
  );
  const parseOptions = useMemo(
    () => ({
      ...(baseDir === undefined ? {} : { baseDir }),
      ...(readExternalSource ? { readExternalSource } : {}),
      ...(strict === undefined ? {} : { strict })
    }),
    [baseDir, readExternalSource, strict]
  );
  const [initialDocument] = useState(() => providedDocument ?? createEditorDocument(source, workbookOptions));
  const [activeSheetIndex, setActiveSheetIndex] = useState(0);
  const [selection, setSelection] = useState<GridSelection>(() => createCellSelection({ sheetIndex: 0, rowIndex: 0, colIndex: 0 }));
  const [editingDraft, setEditingDraft] = useState<EditingDraft | null>(null);
  const { commandError, commandsForView, editorDocument, liveMessage, redo, replaceDocument, setCommandError, setLiveMessage, undo } = useVisualCommandController({
    initialDocument,
    workbookOptions,
    ...(executeCommand === undefined ? {} : { executeCommand }),
    ...(historyController === undefined ? {} : { historyController }),
    ...(onCommandFailure === undefined ? {} : { onCommandFailure }),
    onDocumentApplied: () => {
      setEditingDraft(null);
    },
    onSourceChange
  });
  const computedValues = useComputedValues(editorDocument.source, parseOptions, getSemanticEvaluation);
  const gridRef = useRef<HTMLDivElement>(null);
  const draggingSelectionRef = useRef(false);
  const completedEditRef = useRef<string | null>(null);
  const pendingGridFocusRef = useRef(false);

  useEffect(() => {
    const nextDocument = providedDocument ?? createEditorDocument(source, workbookOptions);
    startTransition(() => {
      replaceDocument(nextDocument);
      setActiveSheetIndex((index) => {
        const requestedIndex = activeSheetName ? nextDocument.workbook.sheets.findIndex((sheet) => sheet.name === activeSheetName) : -1;
        return requestedIndex >= 0 ? requestedIndex : Math.min(index, nextDocument.workbook.sheets.length - 1);
      });
      setSelection((current) => {
        const anchor = clampAddress(current.anchor, nextDocument.workbook);
        const active = clampAddress(current.active, nextDocument.workbook);
        return anchor === current.anchor && active === current.active ? current : { ...current, anchor, active };
      });
      setEditingDraft(null);
    });
  }, [activeSheetName, providedDocument, replaceDocument, source, workbookOptions]);

  useEffect(() => {
    if (!commandError) {
      return;
    }
    const timeout = window.setTimeout(() => {
      setCommandError(null);
    }, 15000);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [commandError, setCommandError]);

  useEffect(() => {
    const stopDragging = () => {
      draggingSelectionRef.current = false;
    };
    window.addEventListener("mouseup", stopDragging);
    window.addEventListener("blur", stopDragging);
    return () => {
      window.removeEventListener("mouseup", stopDragging);
      window.removeEventListener("blur", stopDragging);
    };
  }, []);

  useEffect(() => {
    onDiagnosticsChange?.(editorDocument.diagnostics);
  }, [editorDocument.diagnostics, onDiagnosticsChange]);

  const workbook = editorDocument.workbook;
  const activeSheet = workbook.sheets[activeSheetIndex] ?? workbook.sheets[0] ?? fallbackSheet;
  const visibleRowCount = getVisibleRowCount(activeSheet);
  const visibleColumnCount = getVisibleColumnCount(activeSheet);
  const workbookContext = useMemo(() => (workbook.aliases ? { aliases: workbook.aliases } : {}), [workbook.aliases]);
  const {
    tableViewState,
    tableViewDisabled,
    tableViewEnabled,
    tableProjection,
    displayedRowIndices,
    resolvedSelection,
    updateTableViewState,
    updateColumnViewRule,
    selectSavedView
  } = useTableView({
    source: editorDocument.source,
    projectView,
    activeSheet,
    activeSheetIndex,
    computedValues,
    visibleRowCount,
    selection,
    providedTableViewState,
    onTableViewStateChange,
    setSelection,
    clearEditingDraft: () => {
      setEditingDraft(null);
    }
  });
  const { commit, runCommand } = commandsForView(activeSheetIndex, tableViewEnabled);
  const selected = resolvedSelection.active;
  const selectedDefaultCol = resolvedSelection.kind === "default" ? selected.colIndex : null;
  const gridMode: GridMode = editingDraft ? "edit" : "navigate";
  const selectedCell = selectedDefaultCol === null ? getSelectedCell(workbook, selected) : getDefaultCellAt(activeSheet, selectedDefaultCol);
  const selectedHeadingPrefix = getCellHeadingPrefix(selectedCell);
  const renderedColumnCount = activeSheet.format.kind === "cello" ? Math.max(1, visibleColumnCount) : visibleColumnCount;
  const selectedContentText = getCellContentText(selectedCell);
  const inheritedGroups = selectedDefaultCol === null ? getInheritedModifierGroups(activeSheet, selected.rowIndex, selected.colIndex) : [];
  const selectedColumnResolvedFit = getVisualColumnWidth(workbookContext, activeSheet, selected.colIndex).kind === "fit";
  const selectedColumnWidth = getColumnWidthValue(activeSheet, selected.colIndex);
  const logicalSelectedRange = getSelectionRange(resolvedSelection, visibleRowCount, visibleColumnCount);
  const selectedRange = resolvedSelection.kind === "cells" ? expandRangeForMergedCells(activeSheet, logicalSelectedRange) : logicalSelectedRange;
  const selectedViewRowIndices = tableViewEnabled
    ? getSelectedViewRowIndices(resolvedSelection, displayedRowIndices)
    : Array.from({ length: selectedRange.endRow - selectedRange.startRow + 1 }, (_, offset) => selectedRange.startRow + offset);
  const selectedViewRowSet = new Set(selectedViewRowIndices);
  const modifierScope = resolveModifierScope(resolvedSelection, logicalSelectedRange, activeSheet, displayedRowIndices.length, visibleColumnCount, selectedViewRowIndices);
  const selectedTextColor = getScopedColorValue(activeSheet, selected, modifierScope, "color", defaultTextColor);
  const selectedFillColor = getScopedColorValue(activeSheet, selected, modifierScope, "bg", defaultFillColor);
  const selectedTone = getScopedToneValue(activeSheet, selected, modifierScope);
  const selectedLabel = formatSelectionLabel(activeSheet.name, resolvedSelection, selectedRange);
  const modifierSources =
    selectedDefaultCol === null ? getSelectionModifierSources(activeSheet, selectedRange, modifierScope, selectedViewRowIndices) : [getCellModifierSourceText(selectedCell)];
  const selectedModifierText = getCommonValue(modifierSources) ?? "";
  const modifiersMixed = new Set(modifierSources).size > 1;
  const draftCell = editingDraft ? { key: getCellAddressKey(editingDraft.address), value: editingDraft.value } : null;
  const fitMeasureRef = useRef<HTMLDivElement>(null);
  const fitMeasureEntries = useFitMeasureEntries(workbookContext, activeSheet, activeSheetIndex, visibleColumnCount, computedValues);
  const measuredFitColumnWidths = useMeasuredFitColumnWidths(fitMeasureRef, fitMeasureEntries);
  const selectedMeasuredFitWidth = measuredFitColumnWidths[selected.colIndex];
  const selectedMeasuredFitWidthDisplay = formatMeasuredWidth(selectedMeasuredFitWidth);
  const selectedWidthDisplay = selectedColumnResolvedFit
    ? `fit${selectedMeasuredFitWidthDisplay ? `: ${selectedMeasuredFitWidthDisplay}` : ""}`
    : selectedColumnWidth || defaultColumnWidthPlaceholder;
  const selectedRowWrap = isRowWrap(activeSheet, selected.rowIndex);
  const selectedRowHeight = getRowHeightValue(activeSheet, selected.rowIndex);
  const diagnosticMessage = commandError ?? editorDocument.diagnostics[0]?.message ?? null;

  useEffect(() => {
    if (activeSheet.name) {
      onActiveSheetChange?.(activeSheet.name);
    }
  }, [activeSheet.name, onActiveSheetChange]);

  useEffect(() => {
    if (!editingDraft) {
      return;
    }
    const label = `${getColumnName(editingDraft.address.colIndex)}${editingDraft.address.rowIndex + 1}`;
    const textarea = gridRef.current?.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`);
    if (!textarea || document.activeElement === textarea) {
      return;
    }
    textarea.focus();
    const caret = textarea.value.length;
    textarea.setSelectionRange(caret, caret);
  }, [editingDraft]);

  useLayoutEffect(() => {
    if (editingDraft || !pendingGridFocusRef.current) {
      return;
    }
    pendingGridFocusRef.current = false;
    gridRef.current?.focus();
  }, [editingDraft, selected]);

  useEffect(() => {
    if (editingDraft || resolvedSelection.kind === "default") {
      return;
    }
    const activeCell = gridRef.current?.querySelector<HTMLElement>(`[data-cell-address="${getCellAddressKey(selected)}"]`);
    const scrollIntoView: unknown = activeCell ? Reflect.get(activeCell, "scrollIntoView") : undefined;
    if (activeCell && typeof scrollIntoView === "function") {
      Reflect.apply(scrollIntoView, activeCell, [{ block: "nearest", inline: "nearest" }]);
    }
  }, [editingDraft, resolvedSelection.kind, selected]);

  const selectCell = (rowIndex: number, colIndex: number, extendRange = false) => {
    const next = { sheetIndex: activeSheetIndex, rowIndex, colIndex };
    setSelection((current) => ({
      kind: "cells",
      anchor: extendRange && current.kind === "cells" ? current.anchor : next,
      active: next
    }));
    setEditingDraft(null);
    focusGrid();
  };

  const selectDefaultCell = (colIndex: number) => {
    const next = { sheetIndex: activeSheetIndex, rowIndex: 0, colIndex };
    setSelection({ kind: "default", anchor: next, active: next });
    setEditingDraft(null);
  };

  const selectRow = (rowIndex: number, extendRange: boolean) => {
    const next = { sheetIndex: activeSheetIndex, rowIndex, colIndex: selected.colIndex };
    setSelection((current) => ({
      kind: "rows",
      anchor: extendRange && current.kind === "rows" ? current.anchor : next,
      active: next
    }));
    setEditingDraft(null);
    focusGrid();
  };

  const selectColumn = (colIndex: number, extendRange: boolean) => {
    const next = { sheetIndex: activeSheetIndex, rowIndex: selected.rowIndex, colIndex };
    setSelection((current) => ({
      kind: "columns",
      anchor: extendRange && current.kind === "columns" ? current.anchor : next,
      active: next
    }));
    setEditingDraft(null);
    focusGrid();
  };

  const handleAddSheet = () => {
    const result = runCommand({ type: "add-sheet" });
    if (!result.ok) {
      return;
    }
    const nextSheetIndex = result.document.workbook.sheets.length - 1;
    const nextSelected = { sheetIndex: nextSheetIndex, rowIndex: 0, colIndex: 0 };
    setActiveSheetIndex(nextSheetIndex);
    setSelection(createCellSelection(nextSelected));
    setEditingDraft(null);
  };

  const handleRemoveSheet = () => {
    const result = runCommand({ type: "remove-sheet", sheetIndex: activeSheetIndex });
    if (!result.ok) {
      return;
    }
    const nextSheetIndex = Math.min(activeSheetIndex, result.document.workbook.sheets.length - 1);
    const nextSelected = { sheetIndex: nextSheetIndex, rowIndex: 0, colIndex: 0 };
    setActiveSheetIndex(nextSheetIndex);
    setSelection(createCellSelection(nextSelected));
    setEditingDraft(null);
  };

  const activateSheet = (sheetIndex: number) => {
    const sheet = workbook.sheets[sheetIndex];
    if (!sheet) {
      return;
    }
    const nextSelected = { sheetIndex, rowIndex: 0, colIndex: 0 };
    setActiveSheetIndex(sheetIndex);
    setSelection(createCellSelection(nextSelected));
    setEditingDraft(null);
    onActiveSheetChange?.(sheet.name);
  };

  const { selectionUnavailable, controlsDisabled } = getViewSelectionAvailability(tableViewEnabled, displayedRowIndices, selected.rowIndex, selectedDefaultCol);

  const commitScopedCommand = (createCommand: (target: EditorCommandTarget) => EditorDocumentCommand) => {
    if (controlsDisabled) {
      return;
    }
    const addsHeader = modifierScope === "column" && !activeSheet.rows.some((row) => row.kind === "header");
    if (commit(createCommand(getViewCommandTarget(modifierScope, selected, selectedRange, selectedViewRowIndices, activeSheetIndex))) && addsHeader) {
      setSelection((currentSelection) => shiftSelectionRows(currentSelection, 1));
    }
  };

  const handleToggleModifier = (key: ToggleModifierKey) => {
    commitScopedCommand((target) => ({ type: "toggle-modifier", target, key }));
  };

  const handleSetColor = (key: ColorModifierKey, value: string) => {
    commitScopedCommand((target) => ({ type: "set-color", target, key, value }));
  };

  const handleSetTone = (value: TextTone) => {
    commitScopedCommand((target) => ({ type: "set-tone", target, value }));
  };

  const handleContentChange = (value: string) => {
    if (selectionUnavailable) return;
    commit(
      selectedDefaultCol === null
        ? { type: "update-cell", address: selected, source: value, mode: "content" }
        : {
            type: "update-default",
            sheetIndex: activeSheetIndex,
            colIndex: selectedDefaultCol,
            source: composeCellSource(value, selectedModifierText)
          }
    );
  };

  const handleModifierSourceChange = (value: string) => {
    if (selectionUnavailable) return;
    if (selectedDefaultCol !== null) {
      commit({
        type: "update-default",
        sheetIndex: activeSheetIndex,
        colIndex: selectedDefaultCol,
        source: composeCellSource(selectedContentText, value)
      });
      return;
    }
    commitScopedCommand((target) => ({ type: "update-modifiers", target, source: value }));
  };

  const materializeHeaderCell = (colIndex: number, value: string) => {
    if (!value) {
      return;
    }
    const result = runCommand({ type: "update-header", sheetIndex: activeSheetIndex, colIndex, source: value });
    if (result.ok) {
      const headerRowIndex = result.document.workbook.sheets[activeSheetIndex]?.rows.findIndex((row) => row.kind === "header") ?? 0;
      const address = { sheetIndex: activeSheetIndex, rowIndex: Math.max(0, headerRowIndex), colIndex };
      setSelection(createCellSelection(address));
      setEditingDraft(null);
    }
  };

  const materializeDefaultCell = (colIndex: number, value: string) => {
    if (!value) {
      return;
    }
    const result = runCommand({
      type: "update-default",
      sheetIndex: activeSheetIndex,
      colIndex,
      source: value,
      ensureHeader: true
    });
    if (result.ok) {
      const headerRowIndex = result.document.workbook.sheets[activeSheetIndex]?.rows.findIndex((row) => row.kind === "header") ?? 0;
      const address = { sheetIndex: activeSheetIndex, rowIndex: Math.max(0, headerRowIndex), colIndex };
      setSelection({
        kind: "default",
        anchor: address,
        active: address
      });
    }
  };

  const handleApplyPrefix = (prefix: string) => {
    if (!controlsDisabled) {
      commit({ type: "update-cell", address: selected, source: setHeadingPrefix(selectedContentText, prefix), mode: "raw" });
    }
  };

  const handleToggleInlineStrike = () => {
    if (!controlsDisabled) {
      commit({ type: "update-cell", address: selected, source: toggleWrappedText(selectedContentText, inlineStrikeMarker), mode: "raw" });
    }
  };

  const commitHeaderColumn = (command: EditorDocumentCommand) => {
    const addsHeader = !activeSheet.rows.some((row) => row.kind === "header");
    if (commit(command) && addsHeader) {
      setSelection(createCellSelection({ ...selected, rowIndex: selected.rowIndex + 1 }));
    }
  };

  const focusGrid = () => {
    gridRef.current?.focus();
  };

  const enterEditMode = (address: CellAddress, entry: EditingDraft["entry"], value?: string) => {
    if (selectionUnavailable) return;
    const cell = getCellAt(workbook.sheets[address.sheetIndex], address.rowIndex, address.colIndex);
    const original = getCellContentText(cell);
    completedEditRef.current = null;
    setSelection(createCellSelection(address));
    setEditingDraft({
      address,
      entry,
      original,
      value: entry === "replace" ? (value ?? "") : original
    });
  };

  const commitEditingDraft = (): boolean => {
    if (!editingDraft) {
      return true;
    }
    const draft = editingDraft;
    completedEditRef.current = getCellAddressKey(draft.address);
    setEditingDraft(null);
    if (selectionUnavailable || draft.value === draft.original) {
      return true;
    }
    return commit({ type: "update-cell", address: draft.address, source: draft.value, mode: "content" });
  };

  const cancelEditingDraft = () => {
    if (editingDraft) {
      completedEditRef.current = getCellAddressKey(editingDraft.address);
    }
    setEditingDraft(null);
    pendingGridFocusRef.current = true;
  };

  const moveActiveCell = (direction: MoveDirection, extendRange: boolean) => {
    if (tableViewEnabled && displayedRowIndices.length === 0) return;
    const owner = getMergeOwnerAddress(activeSheet, selected);
    const ownerSpan = getVisualCellSpan(activeSheet, owner.rowIndex, owner.colIndex);
    const verticalPosition = displayedRowIndices.indexOf(owner.rowIndex);
    const verticalRowIndex =
      tableViewEnabled && (direction === "up" || direction === "down")
        ? displayedRowIndices[Math.max(0, Math.min(displayedRowIndices.length - 1, verticalPosition + (direction === "up" ? -1 : 1)))]
        : undefined;
    const adjacent =
      verticalRowIndex !== undefined
        ? { ...owner, rowIndex: verticalRowIndex }
        : direction === "right"
          ? { ...owner, colIndex: owner.colIndex + ownerSpan.colspan }
          : direction === "down"
            ? { ...owner, rowIndex: owner.rowIndex + ownerSpan.rowspan }
            : moveAddress(owner, direction);
    const next = getMergeOwnerAddress(activeSheet, clampAddress(adjacent, workbook));
    setSelection((current) => ({
      kind: "cells",
      anchor: extendRange && current.kind === "cells" ? current.anchor : next,
      active: next
    }));
    pendingGridFocusRef.current = true;
  };

  const commitAndMove = (direction: MoveDirection, extendRange = false) => {
    if (!commitEditingDraft()) {
      return;
    }
    moveActiveCell(direction, extendRange);
  };

  const writeClipboardText = (value: string) => {
    const clipboard = navigator.clipboard as Clipboard | undefined;
    if (clipboard) {
      void clipboard.writeText(value).catch(() => undefined);
    }
  };

  const copySelectedRange = () => {
    const text = copyViewRangeAsTsv(workbook, selectedRange, selectedViewRowIndices);
    writeClipboardText(text);
    const size = { cells: selectedViewRowIndices.length * (selectedRange.endCol - selectedRange.startCol + 1) };
    setLiveMessage(`Copied ${size.cells} ${size.cells === 1 ? "cell" : "cells"}`);
    return text;
  };

  const cutSelectedRange = () => {
    copySelectedRange();
    if (clearVisibleSelection(true)) {
      const size = { cells: selectedViewRowIndices.length * (selectedRange.endCol - selectedRange.startCol + 1) };
      setLiveMessage(`Cut ${size.cells} ${size.cells === 1 ? "cell" : "cells"}`);
    }
  };

  const clearVisibleSelection = (includeModifiers: boolean): boolean => {
    if (!tableViewEnabled) return commit({ type: "clear-range", range: selectedRange, includeModifiers });
    const command = createVisibleClearCommand(activeSheet, selectedRange, selectedViewRowIndices, includeModifiers);
    return command !== undefined && commit(command);
  };

  const pasteTextAtSelection = (text: string) => {
    if (selectionUnavailable) return;
    const matrix = parseClipboardMatrix(text);
    if (matrix.length === 0) {
      return;
    }
    if (tableViewEnabled && !visiblePasteFits(selected, displayedRowIndices, visibleColumnCount, matrix)) {
      setCommandError("The paste does not fit in the active table view. Turn off the view to add rows or columns.");
      return;
    }
    const singleValue = matrix.length === 1 && matrix[0]?.length === 1 ? matrix[0][0] : undefined;
    const selectedCellCount = selectedViewRowIndices.length * (selectedRange.endCol - selectedRange.startCol + 1);
    const fillsSelectedRange = singleValue !== undefined && selectedCellCount > 1;
    const compatibleWithMerges = tableViewEnabled
      ? isVisiblePasteCompatibleWithMergedCells(activeSheet, selected, displayedRowIndices, matrix)
      : isPasteCompatibleWithMergedCells(activeSheet, selected, matrix);
    if (!compatibleWithMerges || (fillsSelectedRange && addressesContainMergedCells(activeSheet, getViewRangeAddresses(selectedRange, selectedViewRowIndices)))) {
      setCommandError("Paste would split or replace part of a merged cell. Paste a range with the same merge layout.");
      return;
    }
    const didCommit = tableViewEnabled
      ? commit(createVisiblePasteCommand(selected, selectedRange, selectedViewRowIndices, displayedRowIndices, matrix, singleValue))
      : fillsSelectedRange
        ? commit({ type: "fill-range", range: selectedRange, source: singleValue })
        : commit({ type: "paste-matrix", start: selected, matrix });
    if (didCommit) {
      const cellCount = matrix.reduce((total, row) => total + row.length, 0);
      setLiveMessage(`Pasted ${cellCount} ${cellCount === 1 ? "cell" : "cells"}`);
      if (singleValue === undefined || selectedCellCount === 1) {
        const rowCount = matrix.length;
        const columnCount = Math.max(0, ...matrix.map((row) => row.length));
        const startPosition = displayedRowIndices.indexOf(selected.rowIndex);
        const active = {
          sheetIndex: selected.sheetIndex,
          rowIndex: tableViewEnabled
            ? (displayedRowIndices[Math.min(displayedRowIndices.length - 1, startPosition + Math.max(0, rowCount - 1))] ?? selected.rowIndex)
            : selected.rowIndex + Math.max(0, rowCount - 1),
          colIndex: selected.colIndex + Math.max(0, columnCount - 1)
        };
        setSelection({ kind: "cells", anchor: selected, active });
      }
    }
  };

  const handleGridKeyDown = (event: ReactKeyboardEvent) => {
    handleGridKeyboardEvent(event, {
      editing: gridMode === "edit",
      editingEntry: editingDraft?.entry,
      selected,
      actions: {
        cancelEditing: cancelEditingDraft,
        clearSelection: () => {
          if (clearVisibleSelection(false)) {
            setLiveMessage("Cleared selection");
          }
        },
        commitAndMove,
        copy: copySelectedRange,
        cut: cutSelectedRange,
        enterEditMode,
        move: moveActiveCell,
        paste: pasteTextAtSelection,
        redo,
        undo
      }
    });
  };

  const handleGridPaste = (event: ReactClipboardEvent) => {
    if (selectedDefaultCol !== null) {
      return;
    }
    const text = event.clipboardData.getData("text/plain");
    if (!text) {
      return;
    }
    event.preventDefault();
    pasteTextAtSelection(text);
  };

  const toolbarModel: EditorToolbarModel = {
    labels,
    selectedLabel,
    selectedContentText,
    selectedModifierText,
    modifiersMixed,
    inheritedGroups,
    controlsDisabled,
    selectionUnavailable,
    boldActive: hasScopedModifier(activeSheet, selected, modifierScope, "bold"),
    italicActive: hasScopedModifier(activeSheet, selected, modifierScope, "italic"),
    strikeActive: hasScopedModifier(activeSheet, selected, modifierScope, "strike"),
    selectedHeadingPrefix,
    selectedTextColor,
    selectedFillColor,
    selectedTone,
    columnsMode: activeSheet.layout?.columns ?? "normal",
    rowsMode: activeSheet.layout?.rows ?? "wrap",
    canAddColumn: visibleRowCount > 0 && !tableViewEnabled,
    viewEnabled: tableViewEnabled,
    selectedColumnResolvedFit,
    selectedWidthDisplay,
    selectedColumnWidth,
    rowLayoutDisabled: controlsDisabled || activeSheet.rows[selected.rowIndex]?.kind === "header",
    selectedRowWrap,
    selectedRowHeight,
    showSourceButton: onRequestSourceView !== undefined
  };

  const toolbarActions: EditorToolbarActions = {
    changeContent: handleContentChange,
    changeModifiers: handleModifierSourceChange,
    toggleModifier: handleToggleModifier,
    toggleInlineStrike: handleToggleInlineStrike,
    applyPrefix: handleApplyPrefix,
    setColor: handleSetColor,
    setTone: handleSetTone,
    setColumnsMode: (value) =>
      commit({
        type: "set-sheet-columns",
        sheetIndex: activeSheetIndex,
        ...(value === "normal" ? {} : { mode: value })
      }),
    setRowsMode: (value) =>
      commit({
        type: "set-sheet-rows",
        sheetIndex: activeSheetIndex,
        ...(value === "wrap" ? {} : { mode: value })
      }),
    mergeLeft: () => commit({ type: "merge-cell", address: selected, direction: "left" }),
    mergeUp: () => commit({ type: "merge-cell", address: selected, direction: "up" }),
    addRow: () =>
      commit({
        type: "add-row",
        sheetIndex: activeSheetIndex,
        ...(visibleRowCount === 0 ? {} : { afterRowIndex: selected.rowIndex })
      }),
    addColumn: () =>
      commit({
        type: "add-column",
        sheetIndex: activeSheetIndex,
        afterColIndex: selected.colIndex
      }),
    toggleColumnFit: () => {
      commitHeaderColumn({
        type: "toggle-column-fit",
        sheetIndex: activeSheetIndex,
        colIndex: selected.colIndex
      });
    },
    setColumnWidth: (value) => {
      if (!value && !selectedColumnWidth) return;
      commitHeaderColumn({
        type: "set-column-width",
        sheetIndex: activeSheetIndex,
        colIndex: selected.colIndex,
        ...(value === undefined ? {} : { value })
      });
    },
    toggleRowWrap: () => commit({ type: "toggle-row-wrap", address: selected }),
    setRowHeight: (value) =>
      commit({
        type: "set-row-height",
        address: selected,
        ...(value === undefined ? {} : { value })
      }),
    requestSourceView: () => onRequestSourceView?.()
  };

  return (
    <main className={["celloVisualEditorShell", className].filter(Boolean).join(" ")}>
      {diagnosticMessage ? (
        <div className="celloVisualCommandError" role="status">
          {diagnosticMessage}
        </div>
      ) : null}
      <section className="celloVisualToolbar" aria-label={labels.toolbar}>
        {activeSheet.format.kind === "cello" ? <EditorToolbarRows actions={toolbarActions} model={toolbarModel} /> : null}

        <SheetTabs
          activeSheetIndex={activeSheetIndex}
          labels={labels}
          workbook={workbook}
          onActivate={activateSheet}
          onAdd={handleAddSheet}
          onRemove={handleRemoveSheet}
          onRename={(name) => commit({ type: "rename-sheet", sheetIndex: activeSheetIndex, name })}
        />
      </section>

      <section className="celloVisualWorkbook" aria-label={labels.workbook}>
        <TableViewBar
          disabled={tableViewDisabled}
          enabled={tableViewEnabled}
          hiddenRowCount={tableProjection.hiddenRowCount}
          labels={labels}
          {...(tableViewState.selectedSavedView === undefined ? {} : { selectedSavedView: tableViewState.selectedSavedView })}
          totalDataRows={activeSheet.rows.filter((row) => row.kind === "data").length}
          views={activeSheet.views}
          onClear={() => {
            updateTableViewState({ enabled: true, columns: [] });
          }}
          {...(activeSheet.format.kind === "cello" && !activeSheet.externalSource && tableViewState.columns.some((rule) => rule.filter || rule.sort)
            ? {
                onSave: (name: string) => {
                  if (!commit({ type: "save-view", sheetIndex: activeSheetIndex, name, columns: tableViewState.columns })) return false;
                  updateTableViewState({ ...tableViewState, selectedSavedView: name.trim() });
                  return true;
                }
              }
            : {})}
          onSelect={selectSavedView}
          onToggle={() => {
            updateTableViewState({ ...tableViewState, enabled: !tableViewState.enabled });
          }}
        />
        <div
          ref={gridRef}
          className="celloVisualGridWrap"
          role="grid"
          tabIndex={0}
          aria-label={labels.workbook}
          aria-multiselectable="true"
          aria-activedescendant={getActiveGridCellId(selected, selectedDefaultCol, displayedRowIndices, visibleColumnCount)}
          aria-rowcount={displayedRowIndices.length}
          aria-colcount={renderedColumnCount}
          onKeyDown={handleGridKeyDown}
          onPaste={handleGridPaste}
          onMouseMove={(event) => {
            if (!draggingSelectionRef.current) {
              return;
            }
            scrollSelectionNearEdge(event.currentTarget, event.clientX, event.clientY);
          }}
        >
          {renderedColumnCount === 0 ? (
            <VisualEmptySheet labels={labels} onAddRow={() => commit({ type: "add-row", sheetIndex: activeSheetIndex })} />
          ) : (
            <table className="celloVisualGrid">
              <VisualColumnHeaders
                sheet={activeSheet}
                sheetIndex={activeSheetIndex}
                workbookContext={workbookContext}
                renderedColumnCount={renderedColumnCount}
                visibleColumnCount={visibleColumnCount}
                selection={resolvedSelection}
                selectedRange={selectedRange}
                selectedRowCount={selectedViewRowIndices.length}
                displayedRowIndices={displayedRowIndices}
                modifierScope={modifierScope}
                measuredFitColumnWidths={measuredFitColumnWidths}
                viewEnabled={tableViewEnabled}
                rules={tableViewState.columns}
                labels={labels}
                onSelectColumn={selectColumn}
                onUpdateRule={updateColumnViewRule}
                onSelectAll={(next) => {
                  setSelection(next);
                  setEditingDraft(null);
                  focusGrid();
                }}
              />
              <tbody>
                {activeSheet.format.kind === "cello" && !activeSheet.rows.some((row) => row.kind === "header") ? (
                  <VisualConfigurationScaffold columnCount={renderedColumnCount} labels={labels} onDefaultCommit={materializeDefaultCell} onHeaderCommit={materializeHeaderCell} />
                ) : null}
                {displayedRowIndices.map((rowIndex, displayIndex) => (
                  <VisualDataRows
                    key={rowIndex}
                    activeSheet={activeSheet}
                    activeSheetIndex={activeSheetIndex}
                    aliases={workbook.aliases}
                    computedValues={computedValues}
                    measuredFitColumnWidths={measuredFitColumnWidths}
                    labels={labels}
                    modifierScope={modifierScope}
                    rowIndex={rowIndex}
                    ariaRowIndex={displayIndex + 1}
                    selectionKind={resolvedSelection.kind}
                    selected={selected}
                    selectedRange={selectedRange}
                    selectedRowIndexes={selectedViewRowSet}
                    rangeStartRow={selectedViewRowIndices[0] ?? selectedRange.startRow}
                    rangeEndRow={selectedViewRowIndices.at(-1) ?? selectedRange.endRow}
                    selectedDefaultCol={selectedDefaultCol}
                    visibleColumnCount={visibleColumnCount}
                    commitCommand={commit}
                    commitEditingDraft={commitEditingDraft}
                    completedEditRef={completedEditRef}
                    gridMode={gridMode}
                    handleGridKeyDown={handleGridKeyDown}
                    draftCell={draftCell}
                    enterEditMode={enterEditMode}
                    selectCell={selectCell}
                    selectRow={selectRow}
                    selectDefaultCell={selectDefaultCell}
                    draggingSelectionRef={draggingSelectionRef}
                    setEditingDraft={setEditingDraft}
                  />
                ))}
              </tbody>
            </table>
          )}
          <span className="celloVisualLiveRegion" aria-live="polite">
            {liveMessage}
          </span>
          <VisualFitMeasure measureRef={fitMeasureRef} entries={fitMeasureEntries} />
        </div>
      </section>
    </main>
  );
}
