import { NumberTools } from "./numberTools.js";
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
