import { useEffect, useRef, useState } from "react";
import { EditorIcon } from "../icons.js";

interface ColorProps {
  label: string;
  value: string;
  fill?: boolean;
  disabled: boolean;
  onCommit: (value: string) => void;
}

const classic = ["#159952", "#e63746", "#ffd12b", "#9052d7", "#2372df", "#ff7c21"];
const textColors = ["#ffffff", "#8b919b", "#f79b9b", "#9adbb4", "#a7c7ff", "#d1b3f6"];
const fills = ["#b0e8c1", "#ffb5b5", "#ffea98", "#d8baff", "#aacaed", "#ffc594"];

function useColorPicker({ value, onCommit }: ColorProps) {
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string>();
  // React maps color onChange to intermediate input events. Only the native
  // change event confirms a choice in the system dialog.
  useEffect(() => {
    const node = input.current;
    if (!node) return;
    function confirm(event: Event) {
      const color = (event.currentTarget as HTMLInputElement).value;
      setPreview(undefined);
      if (color !== value) onCommit(color);
    }
    node.addEventListener("change", confirm);
    return () => {
      node.removeEventListener("change", confirm);
    };
  }, [value, onCommit]);
  function previewColor(event: React.SyntheticEvent<HTMLInputElement>) {
    setPreview(event.currentTarget.value);
  }
  return { input, previewColor, color: preview ?? value };
}

function usePalette() {
  const menu = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!menu.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
    };
  }, [open]);
  function close() {
    setOpen(false);
    menu.current?.querySelector("button")?.focus();
  }
  function onKeyDown(event: React.KeyboardEvent) {
    if (event.key === "Escape") close();
  }
  function onBlur(event: React.FocusEvent) {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }
  function toggle() {
    setOpen(!open);
  }
  return { menu, open, onKeyDown, onBlur, toggle, close };
}

export function ColorTool(props: ColorProps) {
  const { label, value, fill, disabled, onCommit } = props;
  const { menu, open, onKeyDown, onBlur, toggle, close } = usePalette();
  const { input, previewColor, color } = useColorPicker(props);
  function choose(next: string) {
    close();
    onCommit(next);
  }
  function reset() {
    choose("");
  }
  function custom() {
    close();
    input.current?.click();
  }
  return (
    <div ref={menu} className="celloVisualValueMenu celloColorMenu" onKeyDown={onKeyDown} onBlur={onBlur}>
      <button type="button" className="celloVisualColorTool" title={label} aria-label={label} aria-expanded={open} disabled={disabled} onClick={toggle}>
        {fill ? <EditorIcon name="paint" /> : "A"}
        <span style={{ background: color }} />
      </button>
      <input hidden ref={input} type="color" aria-label={label + " custom"} defaultValue={value} disabled={disabled} onInput={previewColor} key={value} />
      {open && (
        <div className="celloVisualValueOptions celloPalette" role="group" aria-label={label}>
          <Swatches fill={!!fill} value={value} choose={choose} />
          <button type="button" aria-label={"Reset " + label} title="Reset" onClick={reset}>
            <EditorIcon name="clear" />
          </button>
          <button type="button" aria-label={"Custom " + label} title="Custom color" onClick={custom}>
            <EditorIcon name="picker" />
          </button>
        </div>
      )}
    </div>
  );
}

function Swatches({ fill, value, choose }: { fill: boolean; value: string; choose: (color: string) => void }) {
  return (
    <>
      {[...(fill ? fills : textColors), ...classic].map((swatch) => (
        <button
          type="button"
          key={swatch}
          title={swatch}
          aria-label={swatch}
          aria-pressed={swatch === value}
          style={{ background: swatch }}
          onClick={() => {
            choose(swatch);
          }}
        />
      ))}
    </>
  );
}
