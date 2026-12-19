import { useEffect, useRef, useState } from "react";
import { CELLO_HEADING_STYLES, ROW_HEIGHT_PRESETS, SHEET_COLUMNS_MODES, SHEET_ROWS_MODES, TEXT_TONES, WIDTH_PRESET_NAMES } from "../../../editor-core/src/internal.js";
import type { ColorModifierKey, TextTone, ToggleModifierKey } from "../../../editor-core/src/internal.js";
import { EditorIcon } from "../icons.js";
import type { CelloVisualEditorLabels } from "../types.js";
import { DraftInput, FormulaEditor, IconButton, IconTextButton, ValueMenu } from "./controls.js";

const headingStyles = CELLO_HEADING_STYLES.map((heading) => ({
  labelKey: heading.level,
  prefix: heading.prefix
}));

interface InheritedGroup {
  scope: string;
  modifiers: Array<{ key: string; raw: string; value?: string }>;
}

export interface EditorToolbarModel {
  labels: CelloVisualEditorLabels;
  selectedLabel: string;
  selectedContentText: string;
  selectedModifierText: string;
  modifiersMixed: boolean;
  inheritedGroups: InheritedGroup[];
  controlsDisabled: boolean;
  selectionUnavailable: boolean;
  boldActive: boolean;
  italicActive: boolean;
  strikeActive: boolean;
  selectedHeadingPrefix: string | undefined;
  selectedTextColor: string;
  selectedFillColor: string;
  selectedTone: string | undefined;
  columnsMode: "normal" | "fit";
  rowsMode: "wrap" | "ellipsis";
  canAddColumn: boolean;
  viewEnabled: boolean;
  selectedColumnResolvedFit: boolean;
  selectedWidthDisplay: string;
  selectedColumnWidth: string | undefined;
  rowLayoutDisabled: boolean;
  selectedRowWrap: boolean;
  selectedRowHeight: string | undefined;
}

export interface EditorToolbarActions {
  changeContent: (value: string) => void;
  changeModifiers: (value: string) => boolean;
  toggleModifier: (key: ToggleModifierKey) => void;
  toggleInlineStrike: () => void;
  applyPrefix: (prefix: string) => void;
  setColor: (key: ColorModifierKey, value: string) => void;
  setTone: (value: TextTone) => void;
  setColumnsMode: (value: "normal" | "fit") => void;
  setRowsMode: (value: "wrap" | "ellipsis") => void;
  mergeLeft: () => void;
  mergeUp: () => void;
  addRow: () => void;
  addColumn: () => void;
  toggleColumnFit: () => void;
  setColumnWidth: (value: string | undefined) => void;
  toggleRowWrap: () => void;
  setRowHeight: (value: string | undefined) => void;
}

type RibbonSection = "cell" | "text" | "table" | "data";

export function EditorToolbarRows({ actions, model, dataControls }: { actions: EditorToolbarActions; model: EditorToolbarModel; dataControls: React.ReactNode }) {
  const { labels } = model;
  const [section, setSection] = useState<RibbonSection>("text");

  return (
    <div className="celloVisualRibbon" data-section={section}>
      <EditorToolbarIdentity actions={actions} model={model} />
      <RibbonSections labels={labels} section={section} onSelect={setSection} />

      <div className="celloVisualToolbarRow celloVisualToolbarFormatRow">
        <div className="celloVisualToolbarGroup celloVisualLabeledGroup" data-ribbon-group="text">
          <span className="celloVisualGroupLabel">{labels.textGroup}</span>
          <TextModifierButton
            active={model.boldActive}
            disabled={model.controlsDisabled}
            label={labels.bold}
            onClick={() => {
              actions.toggleModifier("bold");
            }}
          >
            <strong>B</strong>
          </TextModifierButton>
          <TextModifierButton
            active={model.italicActive}
            disabled={model.controlsDisabled}
            label={labels.italic}
            onClick={() => {
              actions.toggleModifier("italic");
            }}
          >
            <em>I</em>
          </TextModifierButton>
          <TextModifierButton
            active={model.strikeActive}
            disabled={model.controlsDisabled}
            label={labels.strike}
            onClick={() => {
              actions.toggleModifier("strike");
            }}
            onDoubleClick={actions.toggleInlineStrike}
          >
            <span className="celloVisualStrikeIcon">S</span>
          </TextModifierButton>
          {headingStyles.map((style) => (
            <IconTextButton
              key={style.labelKey}
              active={model.selectedHeadingPrefix === style.prefix}
              disabled={model.controlsDisabled}
              label={labels[style.labelKey]}
              text={style.labelKey.toUpperCase()}
              onClick={() => {
                actions.applyPrefix(style.prefix);
              }}
            />
          ))}
          <ColorTool label={labels.textColor} value={model.selectedTextColor} disabled={model.controlsDisabled} onCommit={(value) => actions.setColor("color", value)} />
          <ColorTool fill label={labels.fillColor} value={model.selectedFillColor} disabled={model.controlsDisabled} onCommit={(value) => actions.setColor("bg", value)} />
          <ValueMenu
            ariaLabel={labels.tone}
            buttonClassName={model.selectedTone ? `celloVisualTone celloVisualTone-${model.selectedTone}` : ""}
            displayValue={model.selectedTone ? `${labels.tone}: ${model.selectedTone}` : labels.tone}
            disabled={model.controlsDisabled}
            options={TEXT_TONES.map((tone) => ({
              label: tone,
              value: tone,
              className: `celloVisualTone celloVisualTone-${tone}`
            }))}
            value={model.selectedTone}
            onChange={(value) => {
              actions.setTone(value as TextTone);
            }}
          />
        </div>

        <div className="celloVisualTableFamily" data-ribbon-group="table">
          <span className="celloVisualGroupLabel">{labels.tableGroup}</span>
          <div className="celloVisualToolbarGroup">
            {" "}
            <IconButton label={labels.mergeLeft} icon="mergeLeft" disabled={model.controlsDisabled || model.viewEnabled} onClick={actions.mergeLeft} />
            <IconButton label={labels.mergeUp} icon="mergeUp" disabled={model.controlsDisabled || model.viewEnabled} onClick={actions.mergeUp} />
            <IconButton label={labels.newRow} icon="row" disabled={model.viewEnabled} onClick={actions.addRow} />
            <IconButton label={labels.newColumn} icon="column" disabled={!model.canAddColumn} onClick={actions.addColumn} />
          </div>
          <div className="celloVisualToolbarGroup celloVisualLabeledGroup celloVisualGlobalLayout" data-ribbon-group="table">
            <span className="celloVisualGroupLabel">{labels.globalLayout}</span>
            <ValueMenu
              ariaLabel={labels.columnsMode}
              displayValue={`Col: ${formatLayoutValue(model.columnsMode)}`}
              options={SHEET_COLUMNS_MODES.map((mode) => ({
                label: mode === "normal" ? labels.columnsNormal : labels.columnsFit,
                value: mode
              }))}
              value={model.columnsMode}
              disabled={model.controlsDisabled}
              onChange={(value) => {
                actions.setColumnsMode(value as "normal" | "fit");
              }}
            />
            <ValueMenu
              ariaLabel={labels.rowsMode}
              displayValue={`Row: ${formatLayoutValue(model.rowsMode)}`}
              options={SHEET_ROWS_MODES.map((mode) => ({
                label: mode === "ellipsis" ? labels.rowsEllipsis : labels.rowsWrap,
                value: mode
              }))}
              value={model.rowsMode}
              disabled={model.controlsDisabled}
              onChange={(value) => {
                actions.setRowsMode(value as "wrap" | "ellipsis");
              }}
            />
          </div>

          <div className="celloVisualTableSelection" data-ribbon-group="table">
            <div className="celloVisualToolbarGroup celloVisualLabeledGroup" data-ribbon-group="table">
              <span className="celloVisualGroupLabel">{labels.selectedColumn}</span>
              <button
                type="button"
                className={["celloVisualButton", model.selectedColumnResolvedFit ? "active" : ""].filter(Boolean).join(" ")}
                aria-label={labels.fit}
                title={labels.fit}
                aria-pressed={model.selectedColumnResolvedFit}
                disabled={model.controlsDisabled}
                onClick={actions.toggleColumnFit}
              >
                {labels.fit}
              </button>
              <ValueMenu
                ariaLabel={labels.width}
                displayValue={model.selectedWidthDisplay}
                customPlaceholder={labels.width}
                options={[{ label: labels.defaultOption, value: "" }, ...WIDTH_PRESET_NAMES.map((value) => ({ label: value, value }))]}
                value={model.selectedColumnWidth}
                disabled={model.controlsDisabled}
                onChange={(value) => {
                  actions.setColumnWidth(value.trim() || undefined);
                }}
              />
            </div>

            <div className="celloVisualToolbarGroup celloVisualLabeledGroup" data-ribbon-group="table">
              <span className="celloVisualGroupLabel">{labels.selectedRow}</span>
              <button
                type="button"
                className={["celloVisualButton", model.selectedRowWrap ? "active" : ""].filter(Boolean).join(" ")}
                aria-label={labels.wrap}
                title={labels.wrap}
                aria-pressed={model.selectedRowWrap}
                disabled={model.rowLayoutDisabled}
                onClick={actions.toggleRowWrap}
              >
                {labels.wrap}
              </button>
              <ValueMenu
                ariaLabel={labels.height}
                displayValue={model.selectedRowHeight || "auto"}
                customPlaceholder={labels.height}
                options={ROW_HEIGHT_PRESETS.map((value) => ({
                  label: value,
                  value
                }))}
                value={model.selectedRowHeight || "auto"}
                disabled={model.rowLayoutDisabled}
                onChange={(value) => {
                  actions.setRowHeight(value.trim() || undefined);
                }}
              />
            </div>
          </div>
        </div>
        {dataControls}
      </div>
    </div>
  );
}

function RibbonSections({ labels, section, onSelect }: { labels: CelloVisualEditorLabels; section: RibbonSection; onSelect: (section: RibbonSection) => void }) {
  const sections: ReadonlyArray<readonly [RibbonSection, string]> = [
    ["cell", labels.cellGroup],
    ["text", labels.textGroup],
    ["table", labels.tableGroup],
    ["data", labels.dataGroup]
  ];
  return (
    <div className="celloVisualRibbonSections" role="group" aria-label={labels.toolbarSections}>
      {sections.map(([key, label]) => (
        <button
          key={key}
          type="button"
          className="celloVisualButton"
          title={label}
          aria-pressed={section === key}
          onClick={() => {
            onSelect(key);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function EditorToolbarIdentity({ actions, model }: { actions: EditorToolbarActions; model: EditorToolbarModel }) {
  const { labels } = model;
  return (
    <div className="celloVisualToolbarRow celloVisualToolbarTopRow">
      <div className="celloVisualToolbarGroup celloVisualToolbarIdentity">
        <span className="celloVisualCellAddress">{model.selectionUnavailable ? "—" : model.selectedLabel}</span>
        <FormulaEditor
          key={model.viewEnabled ? model.selectedLabel : undefined}
          label={labels.selectedCellSource}
          disabled={model.selectionUnavailable}
          value={model.selectedContentText}
          deferCommit={model.viewEnabled}
          onChange={actions.changeContent}
        />
      </div>

      <label className="celloVisualModifiersPanel">
        <span>{labels.modifiers}</span>
        <DraftInput
          key={model.selectedLabel}
          aria-label={labels.modifiers}
          value={model.selectionUnavailable ? "" : model.selectedModifierText}
          disabled={model.selectionUnavailable}
          placeholder={model.modifiersMixed ? "Mixed" : undefined}
          onCommit={actions.changeModifiers}
        />
      </label>

      <div className="celloVisualInheritedPanel" aria-label={labels.inherited}>
        <span>{labels.inherited}</span>
        <div>
          {model.inheritedGroups.length > 0 ? (
            model.inheritedGroups.map((group) => (
              <span key={group.scope} className={`celloVisualInheritedToken ${group.scope}`}>
                {group.scope}: {group.modifiers.map(formatInheritedModifier).join("")}
              </span>
            ))
          ) : (
            <span className="celloVisualInheritedEmpty">{labels.noInheritedModifiers}</span>
          )}
        </div>
      </div>
    </div>
  );
}

function TextModifierButton({
  active,
  children,
  disabled,
  label,
  onClick,
  onDoubleClick
}: {
  active: boolean;
  children: React.ReactNode;
  disabled: boolean;
  label: string;
  onClick: () => void;
  onDoubleClick?: () => void;
}) {
  return (
    <button
      type="button"
      className={["celloVisualButton", "celloVisualIconButton", active ? "active" : ""].filter(Boolean).join(" ")}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      {children}
    </button>
  );
}

function formatLayoutValue(value: string): string {
  return (value[0]?.toUpperCase() ?? "") + value.slice(1);
}

function formatInheritedModifier(modifier: { key: string; raw: string; value?: string }): string {
  return modifier.key === "default" && modifier.value ? `[${modifier.value}]` : `[${modifier.raw}]`;
}

function ColorTool({ label, value, fill = false, disabled, onCommit }: { label: string; value: string; fill?: boolean; disabled: boolean; onCommit: (color: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  const [preview, setPreview] = useState<string>();
  // React maps color onChange to intermediate input events. Only the native
  // change event confirms a choice in the system dialog.
  useEffect(() => {
    const node = input.current!;
    const confirm = () => {
      setPreview(undefined);
      if (node.value !== value) onCommit(node.value);
    };
    node.addEventListener("change", confirm);
    return () => node.removeEventListener("change", confirm);
  }, [value, onCommit]);
  const color = preview ?? value;
  const choose = (next: string) => {
    setOpen(false);
    setPreview(undefined);
    onCommit(next);
  };
  return (
    <div
      ref={menu}
      className="celloVisualValueMenu celloColorMenu"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          setOpen(false);
          menu.current?.querySelector("button")?.focus();
        }
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button type="button" className="celloVisualColorTool" title={label} aria-label={label} aria-expanded={open} disabled={disabled} onClick={() => setOpen(!open)}>
        {fill ? <EditorIcon name="paint" /> : "A"}
        <span style={{ background: color }} />
      </button>
      <input
        hidden
        ref={input}
        type="color"
        aria-label={label + " custom"}
        value={color}
        disabled={disabled}
        onInput={(event) => setPreview(event.currentTarget.value)}
        onChange={() => {}}
      />
      {open && (
        <div className="celloVisualValueOptions celloPalette" role="group" aria-label={label}>
          {(fill ? ["#fde2e2", "#ffe5cc", "#fff0bf", "#d9f3e4", "#ddeaff", "#efe1ff"] : ["#c94848", "#ce6529", "#a47a12", "#25845b", "#3269c8", "#8051be"]).map((swatch) => (
            <button type="button" key={swatch} title={swatch} aria-label={swatch} aria-pressed={swatch === value} style={{ background: swatch }} onClick={() => choose(swatch)} />
          ))}
          <button type="button" aria-label={"Reset " + label} title="Reset" onClick={() => choose("")}>
            <EditorIcon name="clear" />
          </button>
          <button
            type="button"
            aria-label={"Custom " + label}
            title="Custom color"
            onClick={() => {
              setOpen(false);
              input.current?.click();
            }}
          >
            <EditorIcon name="picker" />
          </button>
        </div>
      )}
    </div>
  );
}
