"use client";

import { useState } from "react";
import Link from "next/link";
import { DatePicker } from "@/components/DatePicker";
import { DocumentHeader } from "@/components/DocumentHeader";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert, Field } from "@/components/ui";
import { type CashEntry, COINS, NOTES, cashBalances, countedCash } from "@/lib/cash";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import type { SocietyProfile } from "@/lib/society";

const PIECES = [...NOTES.map((v) => ({ key: `note-${v}`, value: v, name: "note" })), ...COINS.map((v) => ({ key: `coin-${v}`, value: v, name: "coin" }))];

/**
 * The cash counted on a day, against the cash book: a sheet to print and
 * sign, for the file and the auditor. Nothing of it is saved. Printed while
 * it is empty, it can be filled in by hand.
 */
export function CashCount({
  society,
  yearLabel,
  entries,
  opening,
  auditHref,
  onClose,
}: {
  society: SocietyProfile;
  yearLabel: string;
  entries: Array<CashEntry & { date: number }>;
  /** Cash in hand on the first day of the year. */
  opening: number;
  /** The page where the auditor's comparison asks for what was counted on the year's last day. */
  auditHref: string;
  onClose: () => void;
}) {
  const range = getFinancialYearRange(yearLabel);
  const [date, setDate] = useState(() => {
    const today = Date.now();
    return formatDate(range && today >= range.end ? range.end - 1 : today);
  });
  const [count, setCount] = useState<Record<string, string>>({});
  const day = parseDDMMYYYY(date);
  const inYear = day !== null && (!range || (day >= range.start && day < range.end));
  const book = inYear ? cashBalances(entries.filter((t) => t.date < day + 86400000), { cash: opening }).cash : null;
  const counted = Object.values(count).some((v) => v.trim() !== "");
  const total = countedCash(count);
  const difference = book === null ? 0 : Math.round((total - book) * 100) / 100;
  const agrees = Math.abs(difference) < 0.005;
  const differenceWords = agrees ? "None" : `${formatMoney(Math.abs(difference))} ${difference > 0 ? "more" : "less"} than the cash book`;

  return (
    <>
      <div className="no-print">
        <Modal
          isOpen
          onClose={onClose}
          unsaved={counted}
          title="Count the cash"
          description="Type how many of each note and coin there are. The sheet isn't kept in the app: print it, sign it and file it."
        >
          <div className="space-y-4">
            <Field label="Counted at the end of" required>
              <DatePicker required value={date} onChange={setDate} />
            </Field>
            {!inYear && <Alert tone="danger">Enter a day of FY {yearLabel} (dd/mm/yyyy).</Alert>}
            <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              {PIECES.map((p) => (
                <div key={p.key} className="flex items-center gap-2 text-sm">
                  <label htmlFor={p.key} className="w-24 text-slate-700">
                    ₹{p.value} {p.name}s
                  </label>
                  <input
                    id={p.key}
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    className="input w-20"
                    value={count[p.key] || ""}
                    onChange={(e) => setCount({ ...count, [p.key]: e.target.value })}
                  />
                  <span className="tabular ml-auto text-slate-600">{count[p.key] ? formatMoney(countedCash({ [p.key]: count[p.key] })) : ""}</span>
                </div>
              ))}
            </div>
            <dl className="space-y-1 rounded-lg bg-slate-50 p-3 text-sm">
              <div className="flex justify-between">
                <dt>Cash counted</dt>
                <dd className="tabular font-semibold">{formatMoney(total)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Balance in the cash book</dt>
                <dd className="tabular font-semibold">{book === null ? "—" : formatMoney(book)}</dd>
              </div>
              {counted && book !== null && (
                <div className={`flex justify-between font-semibold ${agrees ? "text-emerald-700" : "text-red-600"}`}>
                  <dt>Difference</dt>
                  <dd className="tabular">{differenceWords}</dd>
                </div>
              )}
            </dl>
            {counted && day !== null && day + 86400000 === range?.end && (
              <p className="text-sm text-slate-600">
                After printing, type the counted amount also in{" "}
                <Link className="link" href={auditHref}>
                  For the auditor
                </Link>
                .
              </p>
            )}
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                Close
              </button>
              <button type="button" className="btn btn-primary" disabled={!inYear} onClick={() => window.print()}>
                <Icon name="printer" /> Print
              </button>
            </div>
          </div>
        </Modal>
      </div>

      <div className="print-only">
        <article className="print-sheet text-sm">
          <DocumentHeader society={society} title="Cash count" subtitle={`At the end of ${date} · FY ${yearLabel}`} />
          <table className="table mt-4">
            <thead>
              <tr>
                <th>Note or coin</th>
                <th className="num">Number</th>
                <th className="num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {PIECES.map((p) => (
                <tr key={p.key}>
                  <td>
                    ₹{p.value} {p.name}
                  </td>
                  <td className="num">{counted ? Math.floor(Number(count[p.key]) || 0) || "—" : ""}</td>
                  <td className="num">{counted && Number(count[p.key]) ? formatMoney(countedCash({ [p.key]: count[p.key] })) : counted ? "—" : ""}</td>
                </tr>
              ))}
              <tr className="table-total">
                <td colSpan={2}>Cash counted</td>
                <td className="num">{counted ? formatMoney(total) : ""}</td>
              </tr>
              <tr>
                <td colSpan={2}>Balance in the cash book on {date}</td>
                <td className="num">{book === null ? "" : formatMoney(book)}</td>
              </tr>
              <tr>
                <td>Difference</td>
                <td colSpan={2} className="num">
                  {counted ? differenceWords : ""}
                </td>
              </tr>
            </tbody>
          </table>
          <p className="mt-6">The cash was counted in our presence and is in the custody of the society.</p>
          <div className="flex justify-between gap-10 pt-20">
            <span className="w-56 border-t border-slate-500 pt-1">Secretary (name, signature, date)</span>
            <span className="w-56 border-t border-slate-500 pt-1 text-right">Auditor (name, signature, date)</span>
          </div>
        </article>
      </div>
    </>
  );
}
