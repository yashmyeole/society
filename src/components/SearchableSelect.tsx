"use client";

import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/Icon";
import { FieldId } from "@/components/ui";

export interface SearchableSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

/** A row below the options, made from what was typed. */
export interface SearchableSelectExtra {
  /** Chosen as the value; without one the row only says something. */
  value?: string;
  label: string;
  hint?: string;
}

const SMALL_WORDS = new Set(["of", "the", "for", "to", "and", "&"]);

interface SearchableSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: SearchableSelectOption[];
  /** Rows for a name that isn't in the list: to add it, or what to choose instead. */
  extra?: (query: string, found: SearchableSelectOption[]) => SearchableSelectExtra[];
  /** What the box shows for a value that isn't one of the options. */
  shown?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  className?: string;
  triggerClassName?: string;
  disabled?: boolean;
}

export function SearchableSelect({
  value,
  onChange,
  options,
  extra,
  shown,
  placeholder = "Select an option",
  searchPlaceholder = "Search...",
  emptyText = "No matching options",
  className = "",
  triggerClassName = "",
  disabled = false,
}: SearchableSelectProps) {
  // The field's label belongs to this button; what is chosen is read out after it.
  const id = useContext(FieldId);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  /** The row the arrow keys are on; -1 for none. */
  const [active, setActive] = useState(-1);
  const [popupStyle, setPopupStyle] = useState<React.CSSProperties>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const selectedOption = options.find((option) => option.value === value);

  // Every word typed, in any order: "guard salary" and "salary of guard" find "Security Guard Salary".
  const filteredOptions = useMemo(() => {
    const typed = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!typed.length) return options;
    const telling = typed.filter((word) => !SMALL_WORDS.has(word));
    const words = telling.length ? telling : typed;
    return options.filter((option) => {
      const text = `${option.label} ${option.value}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [options, query]);
  const extraRows = isOpen && extra ? extra(query, filteredOptions) : [];

  /** The values the arrow keys go through, as they stand in the list. */
  const reachable = [
    ...filteredOptions.filter((option) => !option.disabled).map((option) => option.value),
    ...extraRows.flatMap((row) => (row.value ? [row.value] : [])),
  ];
  const pick = (next: string) => {
    onChange(next);
    setIsOpen(false);
    // So that Tab goes on to the next field of the form.
    triggerRef.current?.focus({ preventScroll: true });
  };
  const onSearchKey = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!reachable.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((at) => (at < 0 && step < 0 ? reachable.length - 1 : (at + step + reachable.length) % reachable.length));
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (active >= 0 && active < reachable.length) pick(reachable[active]);
      else pickTyped();
    } else if (event.key === "Tab") {
      setIsOpen(false);
      triggerRef.current?.focus({ preventScroll: true });
    }
  };
  /** Enter takes what was typed only when there is no doubt which row is meant. */
  const pickTyped = () => {
    const typed = query.trim().toLowerCase();
    if (!typed) return;
    const enabled = filteredOptions.filter((option) => !option.disabled);
    const named = enabled.find((option) => option.label.trim().toLowerCase() === typed);
    const offered = extraRows.filter((row) => row.value);
    const only = named || (enabled.length + offered.length === 1 ? enabled[0] || offered[0] : undefined);
    if (only?.value) pick(only.value);
  };

  useEffect(() => {
    if (!isOpen) return;

    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!popupRef.current || !popupRef.current.contains(target))
      ) {
        setIsOpen(false);
      }
    };

    // Closes the list only, not the dialog it is in: that would lose the form.
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setIsOpen(false);
      }
    };

    const updatePosition = () => {
      if (!rootRef.current) return;

      const rect = rootRef.current.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const width = Math.min(rect.width, viewportWidth - 16);
      const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));

      setPopupStyle({
        position: "fixed",
        top: rect.bottom + 6,
        left,
        width,
        zIndex: 1000,
      });
    };

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape, true);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    updatePosition();

    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape, true);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && active >= 0) popupRef.current?.querySelector("[data-active]")?.scrollIntoView({ block: "nearest" });
  }, [isOpen, active]);

  useEffect(() => {
    if (!isOpen) return;

    window.requestAnimationFrame(() => {
      searchRef.current?.focus({ preventScroll: true });
    });
  }, [isOpen]);

  return (
    <div ref={rootRef} className={`relative w-full ${className}`}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => {
          if (!isOpen) {
            setQuery("");
            setActive(-1);
          }
          setIsOpen(!isOpen);
        }}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown" || isOpen) return;
          event.preventDefault();
          setQuery("");
          setActive(-1);
          setIsOpen(true);
        }}
        className={`input flex items-center justify-between gap-3 text-left disabled:cursor-not-allowed disabled:opacity-60 ${triggerClassName}`}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-describedby={id && `${id}-chosen`}
      >
        <span
          id={id && `${id}-chosen`}
          className={`truncate ${selectedOption || (value && shown) ? "text-slate-900" : "text-slate-400"}`}
        >
          {selectedOption?.label ?? ((value && shown) || placeholder)}
        </span>
        <svg
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${isOpen ? "rotate-180" : ""}`}
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.168l3.71-3.938a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {isOpen && !disabled && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={popupRef}
              style={popupStyle}
              className="rounded-xl border border-slate-200 bg-white shadow-lg"
            >
              <div className="border-b border-slate-100 p-2">
                <input
                  ref={searchRef}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(-1);
                  }}
                  onKeyDown={onSearchKey}
                  placeholder={searchPlaceholder}
                  className="input text-sm"
                  aria-label={searchPlaceholder}
                />
              </div>
              <div className="max-h-60 overflow-y-auto p-1" role="listbox">
                {filteredOptions.length === 0 ? (
                  extraRows.length > 0 ? null : (
                    <div className="px-3 py-3 text-sm text-slate-500">
                      {emptyText}
                    </div>
                  )
                ) : (
                  filteredOptions.map((option) => {
                    const isSelected = option.value === value;

                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        data-active={reachable[active] === option.value || undefined}
                        disabled={option.disabled}
                        onClick={() => {
                          if (!option.disabled) pick(option.value);
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                          isSelected
                            ? "bg-blue-50 font-semibold text-blue-700"
                            : "text-slate-700 hover:bg-slate-100"
                        } ${reachable[active] === option.value ? "ring-2 ring-inset ring-blue-500" : ""} ${option.disabled ? "cursor-not-allowed opacity-50" : ""}`}
                      >
                        <span>{option.label}</span>
                        {isSelected && (
                          <Icon name="check" className="h-4 w-4" />
                        )}
                      </button>
                    );
                  })
                )}
                {extraRows.map((row) =>
                  row.value ? (
                    <button
                      key={`extra:${row.value}`}
                      type="button"
                      role="option"
                      aria-selected={false}
                      data-active={reachable[active] === row.value || undefined}
                      onClick={() => pick(row.value as string)}
                      className={`mt-1 flex w-full items-start gap-2 rounded-lg border border-dashed border-blue-300 px-3 py-2 text-left text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50 ${
                        reachable[active] === row.value ? "ring-2 ring-inset ring-blue-500" : ""
                      }`}
                    >
                      <Icon name="plus" className="mt-0.5 h-4 w-4 shrink-0" />
                      <span className="min-w-0">
                        <span className="break-words">{row.label}</span>
                        {row.hint && <span className="mt-0.5 block text-xs font-normal text-slate-600">{row.hint}</span>}
                      </span>
                    </button>
                  ) : (
                    <p key={`note:${row.label}`} className="px-3 py-2 text-xs text-slate-500">
                      {row.label}
                    </p>
                  ),
                )}
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
