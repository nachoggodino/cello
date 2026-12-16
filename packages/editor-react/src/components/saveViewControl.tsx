import { useState } from "react";
import { IconButton } from "./controls.js";
import { EditorIcon } from "../icons.js";
import type { CelloVisualEditorLabels } from "../types.js";

export function SaveViewControl({ labels, onSave }: { labels: CelloVisualEditorLabels; onSave: (name: string) => boolean }) {
  const [open, setOpen] = useState(false);
  return open ? (
    <form
      className="celloVisualSavedView"
      onSubmit={(event) => {
        event.preventDefault();
        const name = new FormData(event.currentTarget).get("name");
        if (typeof name === "string" && name.trim() && onSave(name)) setOpen(false);
      }}
    >
      <input name="name" aria-label={labels.viewName} placeholder={labels.viewName} required autoFocus />
      <button type="submit" className="celloVisualButton celloVisualIconButton" aria-label={labels.saveView} title={labels.saveView}>
        <EditorIcon name="save" />
      </button>
      <button
        type="button"
        className="celloVisualViewClear celloVisualIconButton"
        aria-label={labels.cancelSaveView}
        title={labels.cancelSaveView}
        onClick={() => {
          setOpen(false);
        }}
      >
        <EditorIcon name="close" />
      </button>
    </form>
  ) : (
    <IconButton
      label={labels.saveAsView}
      icon="save"
      onClick={() => {
        setOpen(true);
      }}
    />
  );
}
