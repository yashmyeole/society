"use client";

import { useState } from "react";
import { READY_ASSETS } from "@/lib/assetNames";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const isReady = (name: string) => READY_ASSETS.some((r) => same(r, name));
const OWN = "own";

/** The name of a new fixed asset: one of the usual ones, or any other, written. */
export function AssetNameInput({
  id,
  value,
  taken,
  autoFocus,
  onChange,
}: {
  id?: string;
  value: string;
  /** Names of assets that are there already: not offered again. */
  taken: string[];
  autoFocus?: boolean;
  onChange: (name: string) => void;
}) {
  const [own, setOwn] = useState(value !== "" && !isReady(value));
  const ready = READY_ASSETS.filter((name) => same(name, value) || !taken.some((t) => same(t, name)));
  return (
    <div className="space-y-2">
      <select
        id={id}
        className="input"
        aria-label="Fixed asset"
        value={own ? OWN : (READY_ASSETS.find((r) => same(r, value)) ?? "")}
        autoFocus={autoFocus}
        onChange={(e) => {
          setOwn(e.target.value === OWN);
          onChange(e.target.value === OWN ? "" : e.target.value);
        }}
      >
        <option value="">Which asset?</option>
        <option value={OWN}>Other: write name</option>
        {ready.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      {own && (
        <input
          className="input"
          aria-label="Name of the asset"
          placeholder="Its name, as printed in the balance sheet"
          value={value}
          maxLength={80}
          autoFocus
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}
