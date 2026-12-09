import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";

export interface FlatSelectOption {
  value: string;
  label: string;
  group?: string;
}

export interface FlatSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: FlatSelectOption[];
  variant?: "settings" | "inline";
  align?: "left" | "right";
  placement?: "auto" | "down" | "up";
  title?: string;
  ariaLabel?: string;
  className?: string;
  style?: React.CSSProperties;
  menuStyle?: React.CSSProperties;
}

export function FlatSelect({
  value,
  onChange,
  options,
  variant = "settings",
  align,
  placement = "auto",
  title,
  ariaLabel,
  className = "",
  style,
  menuStyle,
}: FlatSelectProps) {
  const [open, setOpen] = useState(false);
  const [resolvedUp, setResolvedUp] = useState(placement === "up");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) ?? options[0],
    [options, value]
  );

  const resolvedAlign = align ?? (variant === "settings" ? "right" : "left");

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const toggleOpen = () => {
    if (!open && placement === "auto" && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      setResolvedUp(spaceBelow < 220 && spaceAbove > spaceBelow);
    } else if (!open) {
      setResolvedUp(placement === "up");
    }
    setOpen((prev) => !prev);
  };

  let lastGroup: string | undefined;

  return (
    <div
      ref={rootRef}
      className={`flat-dropdown flat-dropdown--${variant} ${className}`.trim()}
      data-open={open ? "true" : "false"}
    >
      <button
        ref={triggerRef}
        type="button"
        className="flat-dropdown-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel ?? title}
        title={title}
        style={style}
        onClick={toggleOpen}
      >
        <span className="flat-dropdown-label">{selectedOption?.label ?? value}</span>
        <ChevronDown
          size={variant === "inline" ? 13 : 16}
          className={`flat-dropdown-chevron ${open ? "is-open" : ""}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel ?? title}
          className={`flat-dropdown-menu ${resolvedUp ? "is-up" : "is-down"} ${
            resolvedAlign === "right" ? "align-right" : "align-left"
          }`}
          style={menuStyle}
        >
          {options.map((opt) => {
            const showGroupHeader = opt.group && opt.group !== lastGroup;
            if (opt.group !== lastGroup) {
              lastGroup = opt.group;
            }
            const selected = opt.value === value;
            return (
              <React.Fragment key={`${opt.group ?? ""}:${opt.value}`}>
                {showGroupHeader && (
                  <div className="flat-dropdown-group">{opt.group}</div>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`flat-dropdown-option ${selected ? "is-selected" : ""}`}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                >
                  <span className="flat-dropdown-option-label">{opt.label}</span>
                  <Check
                    size={15}
                    className={`flat-dropdown-check ${selected ? "" : "is-hidden"}`}
                    aria-hidden="true"
                  />
                </button>
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
}
