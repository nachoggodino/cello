import { memo, type RefObject } from "react";
import { getColumnName, getVisualColumnStyle } from "../../../editor-core/src/internal.js";
import type { CellRange, EditorSheet, EditorWorkbook, ViewColumnRule } from "../../../editor-core/src/internal.js";
import type { ModifierScope } from "../derivedSelection.js";
import { withMeasuredFitWidth } from "../fitColumns.js";
import type { FitColumnWidths, FitMeasureEntry } from "../fitColumns.js";
import type { GridSelection } from "../selection.js";
import type { CelloVisualEditorLabels } from "../types.js";
import { renderInlineDisplay } from "../textPresentation.js";
import { ColumnViewButton } from "./tableViews.js";

interface ColumnHeadersProps {
  sheet: EditorSheet;
  sheetIndex: number;
  workbookContext: Pick<EditorWorkbook, "aliases">;
  renderedColumnCount: number;
  visibleColumnCount: number;
  selection: GridSelection;
  selectedRange: CellRange;
  selectedRowCount: number;
  displayedRowIndices: readonly number[];
  modifierScope: ModifierScope;
  measuredFitColumnWidths: FitColumnWidths;
  viewEnabled: boolean;
  rules: readonly ViewColumnRule[];
  filterValid: (source: string) => boolean;
  labels: CelloVisualEditorLabels;
  onSelectColumn: (colIndex: number, extend: boolean) => void;
  onUpdateRule: (colIndex: number, rule: ViewColumnRule) => void;
  onSelectAll: (selection: GridSelection) => void;
}

export function VisualColumnHeaders(props: ColumnHeadersProps) {
  const { sheetIndex, selection, selectedRange, selectedRowCount, displayedRowIndices, visibleColumnCount, renderedColumnCount, onSelectAll } = props;
  const allSelected = selection.kind === "cells" && selectedRowCount === displayedRowIndices.length && selectedRange.endCol - selectedRange.startCol + 1 === visibleColumnCount;
  return (
    <thead>
      <tr role="row">
        <th
          className={`celloVisualCorner ${allSelected ? "selectedHeader" : ""}`}
          onClick={() => {
            const anchor = { sheetIndex, rowIndex: displayedRowIndices[0] ?? 0, colIndex: 0 };
            const active = { sheetIndex, rowIndex: displayedRowIndices.at(-1) ?? 0, colIndex: visibleColumnCount - 1 };
            onSelectAll({ kind: "cells", anchor, active });
          }}
        />
        {Array.from({ length: renderedColumnCount }, (_, colIndex) => (
          <VisualColumnHeader key={colIndex} {...props} colIndex={colIndex} />
        ))}
      </tr>
    </thead>
  );
}

function VisualColumnHeader(props: ColumnHeadersProps & { colIndex: number }) {
  const { colIndex, modifierScope, selectedRange, selection, workbookContext, sheet, measuredFitColumnWidths, viewEnabled, labels, rules, onSelectColumn, onUpdateRule } = props;
  const selected = selection.active;
  const columnSelected = modifierScope === "column" && colIndex >= selectedRange.startCol && colIndex <= selectedRange.endCol;
  const columnActive = modifierScope !== "row" && selected.colIndex === colIndex;
  return (
    <th
      role="columnheader"
      aria-colindex={colIndex + 1}
      aria-selected={columnSelected}
      className={["celloVisualColumnHeader", columnSelected ? "selectedHeader" : "", columnActive ? "activeHeader" : ""].filter(Boolean).join(" ")}
      style={withMeasuredFitWidth(getVisualColumnStyle(workbookContext, sheet, colIndex), measuredFitColumnWidths[colIndex])}
      onClick={(event) => {
        onSelectColumn(colIndex, event.shiftKey);
      }}
    >
      <span className="celloVisualColumnHeaderInner">
        <span>{getColumnName(colIndex)}</span>
        <ColumnViewButton
          colIndex={colIndex}
          columnLabel={getColumnName(colIndex)}
          enabled={viewEnabled}
          labels={labels}
          rule={rules[colIndex]}
          filterValid={props.filterValid}
          onChange={(rule) => {
            onUpdateRule(colIndex, rule);
          }}
        />
      </span>
    </th>
  );
}

export const VisualFitMeasure = memo(function VisualFitMeasure({ measureRef, entries }: { measureRef: RefObject<HTMLDivElement | null>; entries: FitMeasureEntry[] }) {
  return (
    <div ref={measureRef} className="celloVisualFitMeasure" aria-hidden="true">
      {entries.map((entry) => (
        <span key={entry.id} className="celloVisualFitMeasureItem" data-cello-fit-column={entry.colIndex} style={entry.style}>
          {entry.inline ? renderInlineDisplay(entry.text) : entry.text}
        </span>
      ))}
    </div>
  );
});

export function VisualEmptySheet({ labels, onAddRow }: { labels: CelloVisualEditorLabels; onAddRow: () => void }) {
  return (
    <div className="celloVisualEmptySheet">
      <strong>Empty sheet</strong>
      <span>Add a row to start this table.</span>
      <button type="button" className="celloVisualButton celloVisualPrimaryAction" onClick={onAddRow}>
        {labels.newRow}
      </button>
    </div>
  );
}
