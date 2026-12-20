import { TEXT_TONES } from "../../../editor-core/src/internal.js";
import type { TextTone } from "../../../editor-core/src/internal.js";
import { ColorTool } from "./colorTool.js";
import { IconButton, ValueMenu } from "./controls.js";
import type { EditorToolbarActions, EditorToolbarModel } from "./editorToolbar.js";

interface Props {
  model: EditorToolbarModel;
  actions: EditorToolbarActions;
}

export function StructureTools({ model, actions }: Props) {
  const { labels } = model;
  const disabled = model.controlsDisabled || model.viewEnabled;
  return (
    <div className="celloVisualToolbarGroup celloStructureTools">
      <IconButton label={labels.mergeLeft} icon="mergeLeft" disabled={disabled} onClick={actions.mergeLeft} />
      <IconButton label={labels.mergeUp} icon="mergeUp" disabled={disabled} onClick={actions.mergeUp} />
      <IconButton label={labels.unmerge} icon="unmerge" disabled={disabled || !model.canUnmerge} onClick={actions.unmerge} />
      <IconButton label={labels.newRow} icon="row" disabled={model.viewEnabled} onClick={actions.addRow} />
      <IconButton label={labels.newColumn} icon="column" disabled={!model.canAddColumn} onClick={actions.addColumn} />
      <IconButton label={labels.removeRow} icon="removeRow" className="celloRemove" disabled={disabled || !model.canAddColumn} onClick={actions.removeRow} />
      <IconButton label={labels.removeColumn} icon="removeColumn" className="celloRemove" disabled={disabled || !model.canAddColumn} onClick={actions.removeColumn} />
    </div>
  );
}

export function ColorAndNumberTools({ model, actions }: Props) {
  const { labels } = model;
  return (
    <>
      <ColorTool
        label={labels.textColor}
        value={model.selectedTextColor}
        disabled={model.controlsDisabled}
        onCommit={(value) => {
          actions.setColor("color", value);
        }}
      />
      <ColorTool
        fill
        label={labels.fillColor}
        value={model.selectedFillColor}
        disabled={model.controlsDisabled}
        onCommit={(value) => {
          actions.setColor("bg", value);
        }}
      />
      <Tone model={model} actions={actions} />
      <NumberTools model={model} actions={actions} />
    </>
  );
}
function Tone({ model, actions }: Props) {
  const { labels } = model;
  return (
    <ValueMenu
      ariaLabel={labels.tone}
      buttonClassName={model.selectedTone ? `celloToneValue celloVisualTone celloVisualTone-${model.selectedTone}` : "celloToneValue"}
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
  );
}
const units = ["", "€", "$", "£", "%"] as const;
const decimals = Array.from({ length: 101 }, (_, index) => (
  <option key={index} value={index}>
    {index}
  </option>
));
function UnitSelect({ model, actions }: Props) {
  return (
    <select
      aria-label={model.labels.unit}
      title={model.labels.unit}
      value={model.unit}
      disabled={model.controlsDisabled}
      onChange={(event) => {
        actions.setUnit(units.find((u) => u === event.target.value) ?? "");
      }}
    >
      {units.map((u) => (
        <option key={u} value={u}>
          {u || model.labels.unit}
        </option>
      ))}
    </select>
  );
}
function NumberTools({ model, actions }: Props) {
  const { labels, digits, controlsDisabled } = model;
  function decrease() {
    actions.setDigits(Math.max(0, (digits ?? 1) - 1));
  }
  function increase() {
    actions.setDigits(Math.min(100, (digits ?? 0) + 1));
  }
  return (
    <div className="celloNumberTools">
      <button type="button" disabled={controlsDisabled || digits === 0} title={labels.fewerDigits} aria-label={labels.fewerDigits} onClick={decrease}>
        −
      </button>
      <select
        aria-label={labels.digits}
        title={labels.digits}
        value={digits ?? ""}
        disabled={controlsDisabled}
        onChange={(event) => {
          actions.setDigits(event.target.value === "" ? undefined : Number(event.target.value));
        }}
      >
        <option value="">{labels.digits}</option>
        {decimals}
      </select>
      <button type="button" title={labels.moreDigits} aria-label={labels.moreDigits} disabled={controlsDisabled || digits === 100} onClick={increase}>
        +
      </button>
      <UnitSelect model={model} actions={actions} />
    </div>
  );
}
