import { useEffect, useRef, useState } from "react";
import { EditorIcon } from "../icons.js";
import type { EditorToolbarActions, EditorToolbarModel } from "./editorToolbar.js";

interface Props {
  model: EditorToolbarModel;
  actions: EditorToolbarActions;
}

type Tool = "unit" | "digits";
type PanelProps = Props & { close: () => void };

export function NumberTools(props: Props) {
  return (
    <>
      <NumberMenu {...props} tool="digits" />
      <NumberMenu {...props} tool="unit" />
    </>
  );
}

function useNumberMenu() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);
  function onKeyDown(event: React.KeyboardEvent) {
    if (open && event.key === "Escape") {
      event.stopPropagation();
      close();
    }
  }
  return {
    open,
    root,
    trigger,
    close,
    onKeyDown,
    toggle: () => {
      setOpen(!open);
    }
  };
}

function NumberMenu({ model, actions, tool }: Props & { tool: Tool }) {
  const { open, root, trigger, close, onKeyDown, toggle } = useNumberMenu();
  const label = model.labels[tool];
  const value = String(model[tool] ?? "");
  const active = Boolean(value);
  const Panel = tool === "unit" ? UnitPanel : DigitsPanel;
  return (
    <div ref={root} className="celloVisualValueMenu celloNumberMenu" onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        className={`celloVisualButton celloVisualIconButton${active || open ? " active" : ""}`}
        aria-label={label}
        title={active ? `${label} (${value})` : label}
        disabled={model.controlsDisabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={toggle}
      >
        {tool === "unit" ? model.unit || <EditorIcon name="currency" /> : <EditorIcon name="digits" />}
      </button>
      {open && !model.controlsDisabled && (
        <div role="dialog" aria-label={label} className="celloVisualValueOptions celloNumberPanel">
          <Panel model={model} actions={actions} close={close} />
        </div>
      )}
    </div>
  );
}

function UnitPanel({ model, actions, close }: PanelProps) {
  const { labels, unit } = model;
  return (
    <>
      {(["", "€", "$", "£", "%"] as const).map((value) => (
        <button
          type="button"
          key={value}
          aria-pressed={unit === value}
          className={unit === value ? "active" : ""}
          onClick={() => {
            actions.setUnit(value);
            close();
          }}
        >
          {value || `${labels.defaultOption} · ${labels.noUnit}`}
        </button>
      ))}
    </>
  );
}

function DigitsPanel({ model, actions, close }: PanelProps) {
  const { labels, digits } = model;
  const [draft, setDraft] = useState(String(digits ?? ""));
  const value = Number(draft);
  const valid = /^\d+$/.test(draft) && value <= 100;
  function commit() {
    if (!valid) return;
    actions.setDigits(value);
    close();
  }
  function reset() {
    actions.setDigits(undefined);
    close();
  }
  function decrease() {
    setDraft(String(valid ? value - 1 : 0));
  }
  function increase() {
    setDraft(String(valid ? value + 1 : 1));
  }
  return (
    <>
      <button type="button" className={digits === undefined ? "active" : ""} onClick={reset}>
        {labels.defaultOption}
      </button>
      <div className="celloDigitStepper">
        <button type="button" aria-label={labels.fewerDigits} title={labels.fewerDigits} disabled={valid && value === 0} onClick={decrease}>
          −
        </button>
        <DigitInput label={labels.digits} draft={draft} valid={valid} setDraft={setDraft} confirm={commit} />
        <button type="button" aria-label={labels.moreDigits} title={labels.moreDigits} disabled={valid && value === 100} onClick={increase}>
          +
        </button>
      </div>
      <button type="button" disabled={!valid} onClick={commit}>
        {labels.apply}
      </button>
    </>
  );
}

function DigitInput({ label, draft, valid, setDraft, confirm }: { label: string; draft: string; valid: boolean; setDraft: (value: string) => void; confirm: () => void }) {
  return (
    <input
      autoFocus
      type="text"
      inputMode="numeric"
      aria-label={label}
      placeholder="Auto"
      value={draft}
      aria-invalid={!!draft && !valid}
      onChange={(event) => {
        setDraft(event.currentTarget.value);
      }}
      onPaste={(event) => {
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") return;
        event.stopPropagation();
        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          confirm();
        }
      }}
    />
  );
}
