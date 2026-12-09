import { useState } from "react";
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
      <button type="submit" className="celloVisualButton">
        {labels.saveView}
      </button>
      <button
        type="button"
        className="celloVisualViewClear"
        onClick={() => {
          setOpen(false);
        }}
      >
        {labels.cancelSaveView}
      </button>
    </form>
  ) : (
    <button
      type="button"
      className="celloVisualButton"
      onClick={() => {
        setOpen(true);
      }}
    >
      {labels.saveAsView}
    </button>
  );
}
