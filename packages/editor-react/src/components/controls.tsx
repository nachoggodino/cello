import { useEffect, useRef, useState } from "react";
import { EditorIcon } from "../icons.js";
import { renderFormulaHighlight } from "../textPresentation.js";

export function FormulaEditor({
  label,
  value,
  disabled,
  deferCommit,
  onChange
}: {
  label: string;
  value: string;
  disabled: boolean;
  deferCommit: boolean;
  onChange: (value: string) => void;
}) {
  // A partial edit can hide this row and move the selection to another record.
  const [draft, setDraft] = useState<string>();
  const content = disabled ? "" : (draft ?? value);
  return (
    <div className="celloVisualFormulaEditor">
      <div className="celloVisualFormulaHighlight" aria-hidden="true">
        {renderFormulaHighlight(content)}
      </div>
      <textarea
        className={["celloVisualFormulaInput", "celloVisualFormulaArea", content.startsWith("=") ? "hasHighlight" : ""].filter(Boolean).join(" ")}
        aria-label={label}
        rows={1}
        value={content}
        disabled={disabled}
        onChange={(event) => {
          if (deferCommit) setDraft(event.target.value);
          else onChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (!deferCommit || event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            setDraft(undefined);
          } else if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
        onBlur={() => {
          if (draft === undefined) return;
          setDraft(undefined);
          if (draft !== value) onChange(draft);
        }}
      />
    </div>
  );
}

export function IconButton({
  className,
  disabled,
  icon,
  label,
  onClick
}: {
  className?: string;
  disabled?: boolean;
  icon: Parameters<typeof EditorIcon>[0]["name"];
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={["celloVisualButton", "celloVisualIconButton", className].filter(Boolean).join(" ")}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <EditorIcon name={icon} />
    </button>
  );
}

export function IconTextButton({ active, disabled, label, text = label, onClick }: { active?: boolean; disabled?: boolean; label: string; text?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className={["celloVisualButton", "celloVisualTextStyleButton", active ? "active" : ""].filter(Boolean).join(" ")}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      {text}
    </button>
  );
}

export interface ValueMenuOption {
  label: string;
  value: string;
  className?: string;
}

export function ValueMenu({
  ariaLabel,
  buttonClassName,
  customPlaceholder,
  disabled,
  displayValue,
  options,
  value,
  onChange
}: {
  ariaLabel: string;
  buttonClassName?: string;
  customPlaceholder?: string;
  disabled?: boolean;
  displayValue: string;
  options: ValueMenuOption[];
  value: string | undefined;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [customValue, setCustomValue] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeMenu = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", closeMenu);
    return () => {
      document.removeEventListener("mousedown", closeMenu);
    };
  }, [open]);

  const commitCustom = () => {
    if (disabled) return;
    const nextValue = customValue.trim();
    if (nextValue) {
      onChange(nextValue);
      setCustomValue("");
      setOpen(false);
    }
  };

  return (
    <div className="celloVisualValueMenu" ref={ref}>
      <button
        type="button"
        className={["celloVisualButton", buttonClassName].filter(Boolean).join(" ")}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={ariaLabel}
        title={ariaLabel}
        disabled={disabled}
        onClick={() => {
          setOpen((current) => !current);
        }}
      >
        {displayValue}
      </button>
      {open ? (
        <div className="celloVisualValueOptions" role="menu">
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="menuitemradio"
              title={option.label}
              aria-checked={value === option.value}
              className={[option.className, value === option.value ? "active" : ""].filter(Boolean).join(" ")}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              {option.label}
            </button>
          ))}
          {customPlaceholder ? (
            <input
              aria-label={customPlaceholder}
              value={customValue}
              placeholder={customPlaceholder}
              onChange={(event) => {
                setCustomValue(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  commitCustom();
                }
              }}
              onBlur={commitCustom}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// Keep partial syntax out of the document and its undo history.
export function DraftInput({
  value,
  onCommit,
  ...props
}: Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & { value: string; onCommit: (next: string) => boolean }) {
  const [draft, setDraft] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  return (
    <input
      {...props}
      value={draft ?? value}
      aria-invalid={invalid}
      onChange={(event) => {
        setDraft(event.currentTarget.value);
        setInvalid(false);
      }}
      onPaste={(event) => {
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          setDraft(undefined);
          setInvalid(false);
        }
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
      onBlur={() => {
        if (draft === undefined) return;
        if (draft !== value && !onCommit(draft)) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        setDraft(undefined);
      }}
    />
  );
}
