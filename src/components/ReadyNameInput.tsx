"use client";

import { useState } from "react";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const OWN = "own";

/** A name for something new: one of the usual ones, or any other, written. */
export function ReadyNameInput({
  id,
  value,
  ready,
  taken = [],
  label,
  choose,
  empty = "",
  placeholder,
  autoFocus,
  onChange,
}: {
  id?: string;
  value: string;
  /** The usual names. */
  ready: string[];
  /** Names that are there already: not offered again. */
  taken?: string[];
  /** What the name is of, for a screen reader. */
  label: string;
  /** The first choice, before one is made … */
  choose: string;
  /** … and the value it stands for. */
  empty?: string;
  placeholder: string;
  autoFocus?: boolean;
  onChange: (name: string) => void;
}) {
  const known = ready.find((r) => same(r, value));
  const [own, setOwn] = useState(value !== empty && !known);
  /** The box is typed in next only when it was just asked for. */
  const [asked, setAsked] = useState(false);
  return (
    <div className="space-y-2">
      <select
        id={id}
        className="input"
        aria-label={label}
        value={own ? OWN : (known ?? "")}
        autoFocus={autoFocus}
        onChange={(e) => {
          setOwn(e.target.value === OWN);
          setAsked(true);
          onChange(e.target.value === OWN ? "" : e.target.value || empty);
        }}
      >
        <option value="">{choose}</option>
        <option value={OWN}>Other: write name</option>
        {ready
          .filter((name) => same(name, value) || !taken.some((t) => same(t, name)))
          .map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
      </select>
      {own && (
        <input
          className="input"
          aria-label={`${label}: its name`}
          placeholder={placeholder}
          value={value}
          maxLength={80}
          autoFocus={asked}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}
