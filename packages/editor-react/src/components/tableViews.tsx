import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { createPortal } from "react-dom";
import type { SheetView, ViewColumnRule } from "../../../editor-core/src/internal.js";
import { SaveViewControl } from "./saveViewControl.js";
import { IconButton } from "./controls.js";
import { EditorIcon } from "../icons.js";
import type { CelloVisualEditorLabels } from "../types.js";

interface TableViewBarProps {
  disabled: boolean;
  enabled: boolean;
  hiddenRowCount: number;
  labels: CelloVisualEditorLabels;
  selectedSavedView?: string;
  totalDataRows: number;
  views: SheetView[];
  onClear: () => void;
  onSelect: (name: string) => void;
  onSave?: (name: string) => boolean;
  onToggle: () => void;
}

export function TableViewBar({ disabled, enabled, hiddenRowCount, labels, selectedSavedView, totalDataRows, views, onClear, onSave, onSelect, onToggle }: TableViewBarProps) {
  return (
    <div className="celloVisualToolbarGroup celloVisualLabeledGroup celloVisualDataGroup" data-ribbon-group="data">
      <span className="celloVisualGroupLabel">{labels.dataGroup}</span>
      <button
        type="button"
        className={["celloVisualButton", "celloVisualIconButton", "celloVisualViewToggle", enabled ? "active" : ""].filter(Boolean).join(" ")}
        aria-label={labels.filterAndSort}
        aria-pressed={enabled}
        disabled={disabled}
        title={disabled ? labels.verticalMergeViewWarning : labels.filterAndSort}
        onClick={onToggle}
      >
        <EditorIcon name="filter" />
      </button>
      <SavedViewPicker disabled={disabled} labels={labels} selectedSavedView={enabled ? selectedSavedView : undefined} views={views} onSelect={onSelect} />
      {enabled && onSave ? <SaveViewControl labels={labels} onSave={onSave} /> : null}
      <span className="celloVisualViewCount" aria-live="polite">
        {enabled ? `${totalDataRows - hiddenRowCount} of ${totalDataRows} ${labels.rows}` : `${totalDataRows} ${labels.rows}`}
      </span>
      {enabled ? <IconButton label={labels.clearView} icon="clear" onClick={onClear} /> : null}
      {disabled ? (
        <span className="celloVisualViewWarning" role="status">
          {labels.verticalMergeViewWarning}
        </span>
      ) : null}
    </div>
  );
}

interface ColumnViewButtonProps {
  colIndex: number;
  columnLabel: string;
  enabled: boolean;
  labels: CelloVisualEditorLabels;
  portalDocument?: Document;
  rule: ViewColumnRule | undefined;
  filterValid: (source: string) => boolean;
  onChange: (rule: ViewColumnRule) => void;
}

export function ColumnViewButton({ colIndex, columnLabel, enabled, labels, portalDocument = document, rule, filterValid, onChange }: ColumnViewButtonProps) {
  const { open, popoverId, triggerRef, popoverRef, position, toggle, close } = useColumnFilterPopover();
  const active = Boolean(rule?.filter || rule?.sort);
  if (!enabled) return null;
  return (
    <>
      <ColumnFilterTrigger
        colIndex={colIndex}
        columnLabel={columnLabel}
        labels={labels}
        active={active}
        open={open}
        popoverId={popoverId}
        triggerRef={triggerRef}
        onToggle={toggle}
      />
      {open
        ? createPortal(
            <ColumnFilterPopover
              columnLabel={columnLabel}
              labels={labels}
              popoverId={popoverId}
              popoverRef={popoverRef}
              position={position}
              rule={rule}
              filterValid={filterValid}
              triggerRef={triggerRef}
              onChange={onChange}
              onClose={close}
            />,
            portalDocument.body
          )
        : null}
    </>
  );
}

function useColumnFilterPopover() {
  const [open, setOpen] = useState(false);
  const popoverId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const position = useFilterPopoverPosition(open, triggerRef, popoverRef);
  useDismissFilterPopover(open, triggerRef, popoverRef, setOpen);
  const toggle = () => {
    setOpen((current) => !current);
  };
  const close = () => {
    setOpen(false);
  };
  return { open, popoverId, triggerRef, popoverRef, position, toggle, close };
}

interface ColumnFilterPopoverProps {
  columnLabel: string;
  labels: CelloVisualEditorLabels;
  popoverId: string;
  popoverRef: RefObject<HTMLDivElement | null>;
  position: { left: number; top: number };
  rule: ViewColumnRule | undefined;
  filterValid: (source: string) => boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onChange: (rule: ViewColumnRule) => void;
  onClose: () => void;
}

function ColumnFilterPopover({ columnLabel, labels, popoverId, popoverRef, position, rule, filterValid, triggerRef, onChange, onClose }: ColumnFilterPopoverProps) {
  const invalid = Boolean(rule?.filter && !filterValid(rule.filter));
  const closeAndFocus = () => {
    onClose();
    triggerRef.current?.focus();
  };
  return (
    <div
      ref={popoverRef}
      id={popoverId}
      className="celloVisualFilterPopover"
      role="dialog"
      aria-label={`${labels.filterColumn} ${columnLabel}`}
      style={position}
      onClick={(event) => {
        event.stopPropagation();
      }}
      onMouseDown={(event) => {
        event.stopPropagation();
      }}
      onPaste={(event) => {
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") closeAndFocus();
      }}
    >
      <FilterInput columnLabel={columnLabel} labels={labels} rule={rule} invalid={invalid} onChange={onChange} />
      <SortControls labels={labels} rule={rule} onChange={onChange} onClose={closeAndFocus} />
    </div>
  );
}

function useFilterPopoverPosition(open: boolean, triggerRef: RefObject<HTMLButtonElement | null>, popoverRef: RefObject<HTMLDivElement | null>): { left: number; top: number } {
  const [position, setPosition] = useState({ left: 12, top: 12 });
  useLayoutEffect(() => {
    if (!open) return;
    const updatePosition = () => {
      const trigger = triggerRef.current?.getBoundingClientRect();
      const popover = popoverRef.current?.getBoundingClientRect();
      if (!trigger || !popover) return;
      const gutter = 8;
      const viewport = triggerRef.current?.ownerDocument.defaultView ?? window;
      const left = Math.max(gutter, Math.min(trigger.left, viewport.innerWidth - popover.width - gutter));
      const below = trigger.bottom + 5;
      const above = trigger.top - popover.height - 5;
      const top = below + popover.height <= viewport.innerHeight - gutter ? below : Math.max(gutter, above);
      setPosition({ left, top });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    const triggerWindow = triggerRef.current?.ownerDocument.defaultView;
    window.addEventListener("scroll", updatePosition, { capture: true, passive: true });
    if (triggerWindow !== window) {
      triggerWindow?.addEventListener("resize", updatePosition);
      triggerWindow?.addEventListener("scroll", updatePosition, { capture: true, passive: true });
    }
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
      if (triggerWindow !== window) {
        triggerWindow?.removeEventListener("resize", updatePosition);
        triggerWindow?.removeEventListener("scroll", updatePosition, true);
      }
    };
  }, [open, popoverRef, triggerRef]);
  return position;
}

function updateRule(rule: ViewColumnRule | undefined, key: "filter" | "sort", value: string | undefined): ViewColumnRule {
  const next = { ...(rule ?? {}) };
  if (value === undefined) Reflect.deleteProperty(next, key);
  else if (key === "filter") next.filter = value;
  else next.sort = value as "asc" | "desc";
  return next;
}

function SavedViewPicker({
  disabled,
  labels,
  selectedSavedView,
  views,
  onSelect
}: Pick<TableViewBarProps, "disabled" | "labels" | "views" | "onSelect"> & { selectedSavedView: string | undefined }) {
  return (
    <label className="celloVisualSavedView">
      <span>{labels.savedView}</span>
      <select
        aria-label={labels.savedView}
        title={labels.savedView}
        value={selectedSavedView ?? ""}
        disabled={disabled}
        onChange={(event) => {
          onSelect(event.target.value);
        }}
      >
        <option value="">{labels.allRows}</option>
        {views.map((view) => (
          <option key={view.name} value={view.name}>
            {view.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function useDismissFilterPopover(
  open: boolean,
  triggerRef: RefObject<HTMLButtonElement | null>,
  popoverRef: RefObject<HTMLDivElement | null>,
  onOpenChange: (open: boolean) => void
): void {
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !popoverRef.current?.contains(target)) onOpenChange(false);
    };
    const triggerDocument = triggerRef.current?.ownerDocument;
    document.addEventListener("mousedown", close);
    if (triggerDocument !== document) triggerDocument?.addEventListener("mousedown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      if (triggerDocument !== document) triggerDocument?.removeEventListener("mousedown", close);
    };
  }, [open, onOpenChange, triggerRef, popoverRef]);
}

interface ColumnFilterTriggerProps {
  colIndex: number;
  columnLabel: string;
  labels: CelloVisualEditorLabels;
  active: boolean;
  open: boolean;
  popoverId: string;
  triggerRef: RefObject<HTMLButtonElement | null>;
  onToggle: () => void;
}

function ColumnFilterTrigger({ colIndex, columnLabel, labels, active, open, popoverId, triggerRef, onToggle }: ColumnFilterTriggerProps) {
  useNativeFrameTrigger(triggerRef, onToggle);
  return (
    <button
      ref={triggerRef}
      type="button"
      className={["celloVisualColumnFilter", active ? "active" : ""].filter(Boolean).join(" ")}
      aria-label={`${labels.filterColumn} ${columnLabel}${active ? `, ${labels.activeFilter}` : ""}`}
      title={`${labels.filterColumn} ${columnLabel}`}
      aria-expanded={open}
      aria-haspopup="dialog"
      aria-controls={popoverId}
      data-column={colIndex}
      onMouseDown={(event) => {
        event.stopPropagation();
      }}
      onClick={(event) => {
        event.stopPropagation();
        if (event.currentTarget.ownerDocument === document) onToggle();
      }}
    >
      <EditorIcon name="filter" />
    </button>
  );
}

// The preview is a scriptless, same-origin frame. Use a native listener attached
// by the host rather than relying on cross-document React click delegation.
function useNativeFrameTrigger(triggerRef: RefObject<HTMLButtonElement | null>, onToggle: () => void): void {
  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    if (!trigger || trigger.ownerDocument === document) return;
    const toggle = (event: MouseEvent) => {
      event.stopPropagation();
      onToggle();
    };
    trigger.addEventListener("click", toggle);
    return () => {
      trigger.removeEventListener("click", toggle);
    };
  }, [triggerRef, onToggle]);
}

function FilterInput({ columnLabel, labels, rule, invalid, onChange }: Pick<ColumnFilterPopoverProps, "columnLabel" | "labels" | "rule" | "onChange"> & { invalid: boolean }) {
  return (
    <>
      <label>
        <span>
          {labels.filterColumn} {columnLabel}
        </span>
        <input
          autoFocus
          value={rule?.filter ?? ""}
          placeholder={labels.filterPlaceholder}
          aria-invalid={invalid}
          onChange={(event) => {
            onChange(updateRule(rule, "filter", event.target.value || undefined));
          }}
        />
      </label>
      {invalid ? (
        <span className="celloVisualFilterError" role="status">
          {labels.invalidNumberFilter}
        </span>
      ) : null}
    </>
  );
}

function SortControls({ labels, rule, onChange, onClose }: Pick<ColumnFilterPopoverProps, "labels" | "rule" | "onChange" | "onClose">) {
  return (
    <div className="celloVisualFilterSort" role="group" aria-label={labels.sortDirection}>
      {(
        [
          ["", labels.noSort],
          ["asc", labels.sortAscending],
          ["desc", labels.sortDescending]
        ] as const
      ).map(([value, label]) => (
        <button
          key={value}
          type="button"
          className={(rule?.sort ?? "") === value ? "active" : ""}
          title={label}
          onClick={() => {
            onChange(updateRule(rule, "sort", value || undefined));
            onClose();
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
