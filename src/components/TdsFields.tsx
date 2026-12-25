"use client";

import { useEffect } from "react";
import Link from "next/link";
import { SearchableSelect } from "@/components/SearchableSelect";
import { Field } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { NATURE_LABELS, type TdsEntry, type Vendor, adviseTds, workOutTds } from "@/lib/tds";

export interface TdsValue {
  vendorId: string;
  /** Amount of the bill before TDS (only to work out TDS and the amount paid). */
  billAmount: string;
  tdsAmount: string;
  /** GST in the bill, when it shows it separately: no TDS on that part. */
  gst?: string;
  /** The TDS was typed, or saved before: a new date doesn't change it. */
  byHand?: boolean;
  /** What was worked out again, and why the amount paid changed. */
  said?: string;
}

/** An expense whose amount follows from the bill: it isn't typed itself, so bill, TDS and amount paid always add up. */
export const paidFromBill = (value: TdsValue, vendors: Vendor[]): boolean =>
  Number(value.billAmount) > 0 || vendors.some((v) => v.id === value.vendorId && v.nature !== "none");

/** A name that isn't one of the vendors, as a choice in the list. */
const NAMED = "name:";
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * "Paid to" and TDS for an expense: a vendor, or any name that is typed. The expense amount stays what was
 * actually paid; TDS is what was held back from the bill.
 */
export function TdsFields({
  idPrefix,
  vendors,
  payees,
  payee,
  onPayee,
  value,
  onChange,
  amount,
  onAmount,
  date,
  entries,
  yearStart,
  excludeId,
  vendorsHref,
  payeeOnly,
  gstOfEach,
}: {
  idPrefix: string;
  vendors: Vendor[];
  /** Names used before that are no vendors. */
  payees: string[];
  /** The name typed, when it isn't a vendor. */
  payee: string;
  onPayee: (name: string) => void;
  value: TdsValue;
  onChange: (next: TdsValue) => void;
  /** The amount paid, as in the form. */
  amount: string;
  /** Sets the amount paid (bill − TDS). */
  onAmount: (amount: string) => void;
  date: number | null;
  entries: TdsEntry[];
  yearStart: number;
  excludeId?: string;
  vendorsHref: string;
  /** Only "Paid to": several months at once work out TDS month by month in their table. */
  payeeOnly?: boolean;
  /** With payeeOnly: every month has the same bill, so also the same GST. */
  gstOfEach?: boolean;
}) {
  const vendor = vendors.find((v) => v.id === value.vendorId);
  const withTds = !!vendor && vendor.nature !== "none";
  const bill = Number(value.billAmount) || 0;
  const tds = Number(value.tdsAmount) || 0;
  // Without a date yet, count every payment of the year so far.
  const when = date ?? Number.MAX_SAFE_INTEGER;
  const gst = Number(value.gst) || 0;
  const advice = vendor && bill > 0 ? adviseTds(vendor, bill - gst, when, entries, yearStart, excludeId) : null;
  const result = workOutTds(vendor, { bill, gst }, when, entries, yearStart, excludeId);

  const setBill = (change: { billAmount?: string; gst?: string }) => {
    const next = { ...value, ...change, byHand: false, said: "" };
    const typed = Number(next.billAmount) || 0;
    const { tds: suggested, paid } = workOutTds(vendor, { bill: typed, gst: Number(next.gst) || 0 }, when, entries, yearStart, excludeId);
    onChange({ ...next, tdsAmount: suggested ? String(suggested) : "" });
    onAmount(typed > 0 ? String(paid) : "");
  };

  const setTds = (text: string) => {
    onChange({ ...value, tdsAmount: text, byHand: true, said: "" });
    if (bill > 0) onAmount(String(Math.round((bill - (Number(text) || 0)) * 100) / 100));
  };

  const setVendor = (vendorId: string) => {
    const chosen = vendors.find((v) => v.id === vendorId);
    // A saved payment without TDS: what was paid stays; the TDS that is missing is only told.
    if (excludeId && !tds && chosen && chosen.nature !== "none") {
      onChange({ ...value, vendorId, billAmount: value.billAmount || amount, byHand: true, said: "" });
      return;
    }
    onChange({ ...value, vendorId, byHand: false, said: "" });
  };

  // Another vendor or date, or the amount typed before the vendor was chosen: worked out again.
  useEffect(() => {
    if (payeeOnly || value.byHand) return;
    if (!withTds) {
      if (!bill) return;
      onChange({
        ...value,
        billAmount: "",
        tdsAmount: "",
        gst: "",
        said: tds > 0 ? `No TDS is taken off now: the whole bill of ${formatMoney(bill)} is paid.` : "",
      });
      onAmount(String(bill));
      return;
    }
    if (!bill) {
      const typed = Number(amount) || 0;
      if (typed > 0) onChange({ ...value, billAmount: String(typed), said: "" });
      return;
    }
    if (result.tds !== tds) {
      onChange({
        ...value,
        tdsAmount: result.tds ? String(result.tds) : "",
        said: `The TDS was worked out${tds ? " again" : ""}: ${formatMoney(result.tds)}${tds ? ` (it was ${formatMoney(tds)})` : ""}. The amount paid is now ${formatMoney(result.paid)}.`,
      });
      onAmount(String(result.paid));
    }
  });

  const gstField = (label: string) => (
    <Field label={label} htmlFor={`${idPrefix}-gst`} hint="Only if the bill shows GST separately: no TDS on that part.">
      <input
        id={`${idPrefix}-gst`}
        className="input"
        type="number"
        min="0"
        step="0.01"
        inputMode="decimal"
        value={value.gst || ""}
        onChange={(e) => (payeeOnly ? onChange({ ...value, gst: e.target.value }) : setBill({ gst: e.target.value }))}
      />
    </Field>
  );

  return (
    <div className="space-y-3">
      <Field
        label="Paid to"
        hint={
          vendors.length === 0 ? (
            <>
              Optional: type the name of the person or firm. Add contractors and professionals in{" "}
              <Link className="link" href={vendorsHref}>
                Vendors &amp; TDS
              </Link>{" "}
              to work out TDS.
            </>
          ) : (
            "Optional: choose a vendor, or type the name of the person or firm."
          )
        }
      >
        <SearchableSelect
          value={value.vendorId || (payee ? NAMED + payee : "")}
          onChange={(next) => {
            const name = next.startsWith(NAMED) ? next.slice(NAMED.length) : "";
            onPayee(name);
            setVendor(name ? "" : next);
          }}
          options={[
            ...(value.vendorId || payee ? [{ value: "", label: "Not set" }] : []),
            ...vendors.filter((v) => !v.unused || v.id === value.vendorId).map((v) => ({ value: v.id, label: `${v.name}${v.pan ? "" : " (no PAN)"}` })),
            ...payees.filter((name) => !vendors.some((v) => sameName(v.name, name))).map((name) => ({ value: NAMED + name, label: name })),
          ]}
          shown={payee}
          placeholder="Not set"
          searchPlaceholder="Search, or type a name"
          emptyText="No one yet"
          extra={(query) => {
            const name = query.trim().replace(/\s+/g, " ").slice(0, 80);
            const old = vendors.find((v) => v.unused && sameName(v.name, name));
            if (old) return [{ label: `“${old.name}” is marked as no longer used in Vendors & TDS.` }];
            if (!name || [...vendors.map((v) => v.name), ...payees].some((n) => sameName(n, name))) return [];
            return [{ value: NAMED + name, label: `Paid to “${name}”` }];
          }}
        />
      </Field>

      {payeeOnly && withTds && vendor && (
        <p className="text-xs text-slate-600">
          {NATURE_LABELS[vendor.nature]}
          {!vendor.pan ? " · no PAN, so TDS is 20%" : ""}. TDS for each month is worked out in the table below.
        </p>
      )}
      {payeeOnly && withTds && gstOfEach && gstField("GST in each month's bill (₹)")}
      {!payeeOnly && (withTds || tds > 0) && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          {vendor && withTds && (
            <p className="mb-2 text-xs text-slate-600">
              {NATURE_LABELS[vendor.nature]}
              {!vendor.pan ? " · no PAN, so TDS is 20%" : ""}
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Bill amount, before TDS (₹)" htmlFor={`${idPrefix}-bill`}>
              <input
                id={`${idPrefix}-bill`}
                className="input"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={value.billAmount}
                onChange={(e) => setBill({ billAmount: e.target.value })}
              />
            </Field>
            <Field label="TDS deducted (₹)" htmlFor={`${idPrefix}-tds`}>
              <input
                id={`${idPrefix}-tds`}
                className="input"
                type="number"
                min="0"
                step="1"
                inputMode="decimal"
                value={value.tdsAmount}
                onChange={(e) => setTds(e.target.value)}
              />
            </Field>
            {gstField("GST in this bill (₹)")}
          </div>
          {advice && (
            <p className={`mt-2 text-xs ${advice.applies ? "text-amber-700" : "text-slate-600"}`}>
              {advice.reason}
              {advice.applies && tds !== advice.amount ? ` Suggested: ${formatMoney(advice.amount)}.` : ""}
            </p>
          )}
          {bill > 0 && (
            <p className="mt-1 text-xs text-slate-600">
              Amount paid = bill {formatMoney(bill)} less TDS {formatMoney(tds)} = {formatMoney(bill - tds)}
            </p>
          )}
        </div>
      )}
      {!payeeOnly && value.said && (
        <p className="text-xs font-medium text-amber-700" role="status">
          {value.said}
        </p>
      )}
    </div>
  );
}
