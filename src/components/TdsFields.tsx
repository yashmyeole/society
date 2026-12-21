"use client";

import Link from "next/link";
import { Field } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { NATURE_LABELS, type TdsEntry, type Vendor, adviseTds } from "@/lib/tds";

export interface TdsValue {
  vendorId: string;
  /** Amount of the bill before TDS (only to work out TDS and the amount paid). */
  billAmount: string;
  tdsAmount: string;
}

/**
 * "Paid to" and TDS for an expense. The expense amount stays what was
 * actually paid; TDS is what was held back from the bill.
 */
export function TdsFields({
  idPrefix,
  vendors,
  value,
  onChange,
  onAmount,
  date,
  entries,
  yearStart,
  excludeId,
  vendorsHref,
  payeeOnly,
}: {
  idPrefix: string;
  vendors: Vendor[];
  value: TdsValue;
  onChange: (next: TdsValue) => void;
  /** Sets the amount paid (bill − TDS). */
  onAmount: (amount: string) => void;
  date: number | null;
  entries: TdsEntry[];
  yearStart: number;
  excludeId?: string;
  vendorsHref: string;
  /** Only "Paid to": several months at once work out TDS month by month in their table. */
  payeeOnly?: boolean;
}) {
  const vendor = vendors.find((v) => v.id === value.vendorId);
  const withTds = !!vendor && vendor.nature !== "none";
  const bill = Number(value.billAmount) || 0;
  const tds = Number(value.tdsAmount) || 0;
  // Without a date yet, count every payment of the year so far.
  const when = date ?? Number.MAX_SAFE_INTEGER;
  const advice = vendor && bill > 0 ? adviseTds(vendor, bill, when, entries, yearStart, excludeId) : null;

  const setBill = (text: string) => {
    const amount = Number(text) || 0;
    const a = vendor && amount > 0 ? adviseTds(vendor, amount, when, entries, yearStart, excludeId) : null;
    const suggested = a?.applies ? a.amount : 0;
    onChange({ ...value, billAmount: text, tdsAmount: suggested ? String(suggested) : "" });
    if (amount > 0) onAmount(String(Math.round((amount - suggested) * 100) / 100));
  };

  const setTds = (text: string) => {
    onChange({ ...value, tdsAmount: text });
    if (bill > 0) onAmount(String(Math.round((bill - (Number(text) || 0)) * 100) / 100));
  };

  return (
    <div className="space-y-3">
      <Field
        label="Paid to"
        htmlFor={`${idPrefix}-vendor`}
        hint={
          vendors.length === 0 ? (
            <>
              Optional. Add contractors and professionals in{" "}
              <Link className="link" href={vendorsHref}>
                Vendors &amp; TDS
              </Link>{" "}
              to track TDS.
            </>
          ) : (
            "Optional: the contractor, professional or landlord."
          )
        }
      >
        <select
          id={`${idPrefix}-vendor`}
          className="input"
          value={value.vendorId}
          onChange={(e) => onChange({ ...value, vendorId: e.target.value })}
        >
          <option value="">Not set</option>
          {vendors.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
              {v.pan ? "" : " (no PAN)"}
            </option>
          ))}
        </select>
      </Field>

      {payeeOnly && withTds && vendor && (
        <p className="text-xs text-slate-600">
          {NATURE_LABELS[vendor.nature]}
          {!vendor.pan ? " · no PAN, so TDS is 20%" : ""}. TDS for each month is worked out in the table below.
        </p>
      )}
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
                onChange={(e) => setBill(e.target.value)}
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
          </div>
          {advice && (
            <p className={`mt-2 text-xs ${advice.applies ? "text-amber-700" : "text-slate-600"}`}>
              {advice.reason}
              {advice.applies && tds !== advice.amount ? ` Suggested: ${formatMoney(advice.amount)}.` : ""}
            </p>
          )}
          {bill > 0 && <p className="mt-1 text-xs text-slate-600">Amount paid = {formatMoney(bill - tds)}</p>}
        </div>
      )}
    </div>
  );
}
