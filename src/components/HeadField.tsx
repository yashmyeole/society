"use client";

import { useState, type ReactNode } from "react";
import { SearchableSelect, type SearchableSelectExtra, type SearchableSelectOption } from "@/components/SearchableSelect";
import { Field } from "@/components/ui";
import { type ChartConfig, headKey } from "@/lib/accounts";
import {
  type Charge,
  type EntryKind,
  type HeadPlace,
  HEAD_LENGTH,
  OF_THE_YEAR,
  headPlaces,
  isAsked,
  likelyPlace,
  optionOf,
  placeNote,
  placeWithin,
  sameHead,
  tidyHead,
  typedHead,
} from "@/lib/ownHeads";

/**
 * The head of an entry: one from the list, or a name of the society's own,
 * typed. A new one is income or an expense of the year unless its name says
 * otherwise ("Watchman loan"); where it goes is shown and can be changed. When
 * the name leaves it open, the form can't be saved before it is chosen.
 */
export function HeadField({
  kind,
  label,
  hint,
  value,
  options,
  chart,
  charges = [],
  place,
  canPlace,
  onChange,
}: {
  kind: EntryKind;
  label: string;
  hint?: ReactNode;
  value: string;
  options: SearchableSelectOption[];
  chart: ChartConfig;
  /** What members are billed for. */
  charges?: Charge[];
  /** Where a new head goes (ownHeads.ts); of no meaning for one in the list. */
  place: HeadPlace;
  /** May add an item to the society's balance sheet. */
  canPlace: boolean;
  onChange: (value: string, place: HeadPlace) => void;
}) {
  const known = options.some((o) => sameHead(o.value, value));
  const isNew = !!value && !known;
  const what = kind === "income" ? "income" : "expense";
  const goesTo = isNew ? (canPlace ? place : OF_THE_YEAR) : chart.heads?.[headKey(kind, value)];
  const note = value && goesTo ? placeNote(kind, value, goesTo, chart) : "";

  const extra = (query: string, found: SearchableSelectOption[]): SearchableSelectExtra[] => {
    const name = tidyHead(query);
    if (!name) return [{ label: `Not in the list? Type its name above to add your own ${what} head.` }];
    if (name.length > HEAD_LENGTH) return [{ label: `Please keep the name of the head under ${HEAD_LENGTH} letters.` }];
    const typed = typedHead(kind, name, charges);
    const use = typed.use && options.find((o) => o.value === typed.use);
    const rows: SearchableSelectExtra[] = [];
    if (use && !found.includes(use)) rows.push({ value: use.value, label: `Use “${use.label}”`, hint: typed.why });
    else if (typed.why && !use) rows.push({ label: typed.why });
    if (typed.add && !options.some((o) => sameHead(o.value, name) || sameHead(o.label, name))) {
      rows.push({ value: name, label: `Add “${name}” as a new ${what} head` });
    }
    return rows;
  };

  return (
    <div className="space-y-2">
      <Field label={label} required hint={isNew ? undefined : hint}>
        <SearchableSelect
          value={value}
          onChange={(next) => onChange(next, options.some((o) => o.value === next) ? OF_THE_YEAR : likelyPlace(kind, next, chart))}
          options={options}
          extra={extra}
          shown={value}
          placeholder={`Select ${what} head`}
          searchPlaceholder={`Search, or type a new ${what} head`}
          emptyText="Not in the list."
        />
      </Field>
      {isNew && (
        <NewHead key={value} kind={kind} name={value} chart={chart} place={canPlace ? place : OF_THE_YEAR} onPlace={canPlace ? (next) => onChange(value, next) : undefined} />
      )}
      {note && <p className="text-xs text-slate-600">{note}</p>}
    </div>
  );
}

/** Where a head that wasn't there before goes. */
function NewHead({
  kind,
  name,
  chart,
  place,
  onPlace,
}: {
  kind: EntryKind;
  name: string;
  chart: ChartConfig;
  place: HeadPlace;
  onPlace?: (place: HeadPlace) => void;
}) {
  const [open, setOpen] = useState(place !== OF_THE_YEAR);
  const options = headPlaces(kind, name, chart);
  const asked = isAsked(place);
  const chosen = asked ? options.find((o) => place === `ask:${o.id}`) : optionOf(options, place);
  const ofTheYear = kind === "income" ? "income of the year" : "an expense of the year";
  if (!open) {
    return (
      <p className="text-xs text-slate-600">
        New head “{name}”. It counts as {ofTheYear}, and next time it is in the list.
        {onPlace && (
          <>
            {" "}
            <button type="button" className="link" onClick={() => setOpen(true)}>
              {kind === "income" ? "It isn't income of the year" : "It isn't an expense of the year"}
            </button>
          </>
        )}
      </p>
    );
  }
  return (
    <fieldset className="card-muted p-3">
      <legend className="sr-only">What is “{name}”?</legend>
      <p className="mb-2 text-sm font-medium text-slate-900">New head “{name}”: what is it?</p>
      <div className="space-y-1.5">
        {options.map((o) => (
          <label key={o.id} className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
            <input
              type="radio"
              className="mt-1"
              name={`place-${kind}`}
              required
              checked={chosen?.id === o.id}
              onChange={() => onPlace?.(placeWithin(o, kind, name, chart))}
            />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
      {chosen && chosen.id !== "ie" && chosen.places.length === 1 && (
        <p className="mt-3 text-sm text-slate-700">
          {chosen.id === "fund" ? "Fund" : "Line of the balance sheet"}: <span className="font-medium text-slate-900">{chosen.places[0].label}</span>
        </p>
      )}
      {chosen && chosen.places.length > 1 && (
        <div className="mt-3">
          <Field label={chosen.id === "fund" ? "Which fund?" : "Which line of the balance sheet?"} htmlFor={`place-of-${kind}`}>
            <select id={`place-of-${kind}`} className="input" required value={asked ? "" : place} onChange={(e) => onPlace?.(e.target.value)}>
              {asked && <option value="">Choose…</option>}
              {chosen.places.map((p) => (
                <option key={p.place} value={p.place}>
                  {p.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}
      <p className="mt-2 text-xs text-slate-600">
        {place === "tdsReceivable" ? "It isn't in the Income & Expenditure A/c." : chosen ? chosen.hint || `It counts as ${ofTheYear}, and next time it is in the list.` : "Please choose: the name doesn't say it."}
      </p>
    </fieldset>
  );
}
