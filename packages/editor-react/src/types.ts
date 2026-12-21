import type { EditorCommandFailure, EditorDocument } from "../../editor-core/src/model.js";
import type { EditorSession } from "../../editor-core/src/session-model.js";

export interface CelloVisualEditorLabels {
  bold: string;
  cellScope: string;
  columnScope: string;
  defaultsRow: string;
  deleteSheet: string;
  fillColor: string;
  h1: string;
  h2: string;
  h3: string;
  headerRow: string;
  inherited: string;
  italic: string;
  mergeLeft: string;
  mergeUp: string;
  newColumn: string;
  removeRow: string;
  removeColumn: string;
  unmerge: string;
  unit: string;
  noUnit: string;
  apply: string;
  digits: string;
  moreDigits: string;
  fewerDigits: string;
  newRow: string;
  newSheet: string;
  noInheritedModifiers: string;
  modifiers: string;
  propertyScope: string;
  renameSheet: string;
  selectedColumn: string;
  selectedRow: string;
  rowScope: string;
  rowsMode: string;
  selectedCellSource: string;
  source: string;
  strike: string;
  tableGroup: string;
  globalLayout: string;
  textColor: string;
  textGroup: string;
  cellGroup: string;
  dataGroup: string;
  toolbarSections: string;
  tone: string;
  toolbar: string;
  workbook: string;
  workbookSheets: string;
  columnsMode: string;
  defaultOption: string;
  columnsNormal: string;
  columnsFit: string;
  rowsEllipsis: string;
  rowsWrap: string;
  fit: string;
  width: string;
  wrap: string;
  height: string;
  filterAndSort: string;
  allRows: string;
  clearView: string;
  savedView: string;
  saveAsView: string;
  viewName: string;
  saveView: string;
  cancelSaveView: string;
  filterColumn: string;
  noSort: string;
  sortAscending: string;
  sortDescending: string;
  sortDirection: string;
  activeFilter: string;
  filterPlaceholder: string;
  invalidNumberFilter: string;
  rows: string;
  verticalMergeViewWarning: string;
}

export interface VisualSelectionSummary {
  cells: number;
  rows: number;
  columns: number;
}

interface CelloVisualEditorBaseProps {
  onSelectionChange?: (summary: VisualSelectionSummary) => void;
  className?: string;
  labels?: Partial<CelloVisualEditorLabels>;
  onRequestSourceView?: () => void;
  onCommandFailure?: (failure: EditorCommandFailure) => void;
  onDiagnosticsChange?: (diagnostics: EditorDocument["diagnostics"]) => void;
}

export interface SessionCelloVisualEditorProps extends CelloVisualEditorBaseProps {
  session: EditorSession;
  onActiveSheetChange?: (sheetName: string) => void;
}

export type CelloVisualEditorProps = SessionCelloVisualEditorProps;
