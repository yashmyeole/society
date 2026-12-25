"use client";

import { useState } from "react";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { type PublicStatement, finishedOn } from "@/lib/publicStatement";
import { paidUpToLabel } from "@/lib/memberDues";
import { dueOn, isUpcomingRow, paidUpToOn } from "@/lib/memberPortal";
import { isUpiId, upiLink } from "@/lib/society";
import { UpiQr } from "@/components/UpiQr";
import { Icon } from "@/components/Icon";

const balanceText = (n: number) =>
  Math.abs(n) < 0.005 ? "Nil" : n > 0 ? `${formatMoney(n)} due` : `${formatMoney(-n)} advance`;

/** A member's shared statement (the page a statement link opens). */
export function PublicStatementView({ s }: { s: PublicStatement }) {
  return (
    <main className="min-h-screen bg-slate-50 px-3 py-6 sm:px-6">
      <div className="mx-auto max-w-3xl">
        <StatementCopyView s={s} />
      </div>
    </main>
  );
}

/**
 * A copy of a member's statement (statement link or member portal). What is
 * due is worked out for the day it is opened: bills fall due on their dates,
 * payments show once the society updates the copy. For a year that is over it
 * is the balance on its last day, with nothing to pay from it.
 */
export function StatementCopyView({ s }: { s: PublicStatement }) {
  const [now] = useState(() => Date.now());
  const rows = s.rows || [];
  const lastDay = finishedOn(s.yearLabel, now);
  const due = lastDay === null ? dueOn(s, now) : s.closingDue;
  const paidUpTo = lastDay === null && due > 0.005 ? paidUpToOn(s, now) : undefined;
  const pay = due > 0 ? due : 0;
  const canPay = lastDay === null && pay > 0 && isUpiId(s.upiId);
  const note = `Dues ${s.location || s.memberName}`.slice(0, 50);

  return (
    <div className="space-y-4">
      <header className="card p-5 text-center">
        <h1 className="text-lg font-bold text-slate-900">{s.societyName}</h1>
        {s.societyAddress && <p className="text-sm text-slate-600">{s.societyAddress}</p>}
        {s.registrationNo && <p className="text-xs text-slate-500">Reg. no. {s.registrationNo}</p>}
        <p className="mt-3 text-sm font-semibold text-slate-800">Maintenance statement · FY {s.yearLabel}</p>
        <p className="text-sm text-slate-700">
          {s.memberName}
          {s.location ? ` · ${s.location}` : ""}
        </p>
      </header>

      <section className="card p-5">
        <div className={`grid gap-4 text-sm ${lastDay === null ? "grid-cols-2" : ""}`}>
          <div>
            <p className="text-slate-500">{lastDay === null ? "Balance today" : `Balance on ${formatDate(lastDay)}`}</p>
            <p
              className={`tabular text-2xl font-bold ${
                due > 0.005 && paidUpTo === undefined ? "text-red-600" : "text-emerald-700"
              }`}
            >
              {paidUpTo === undefined ? balanceText(due) : paidUpToLabel(paidUpTo)}
            </p>
            {paidUpTo !== undefined && (
              <p className="text-sm text-slate-700">{formatMoney(due)} is left for the months to come</p>
            )}
            {lastDay === null ? (
              <p className="text-xs text-slate-500">Payments recorded up to {formatDate(s.updatedAt)}</p>
            ) : (
              <p className="mt-1 text-sm text-slate-700">
                This year is over. Payments made after {formatDate(lastDay)} are in the next year&apos;s statement: look there for
                what is due now.
              </p>
            )}
          </div>
          {lastDay === null && (
            <div className="text-right">
              <p className="text-slate-500">At the end of the year</p>
              <p className="tabular text-lg font-semibold text-slate-900">{balanceText(s.closingDue)}</p>
              <p className="text-xs text-slate-500">with bills not yet due</p>
            </div>
          )}
        </div>
        {canPay && (
          <div className="mt-5 flex flex-col items-center gap-3 border-t border-slate-100 pt-5 sm:flex-row sm:justify-between">
            <a
              href={upiLink({ upiId: s.upiId, payee: s.payee, amount: pay, note })}
              className="btn btn-primary w-full sm:w-auto"
            >
              <Icon name="wallet" /> Pay {formatMoney(pay)} by UPI
            </a>
            <UpiQr upiId={s.upiId} payee={s.payee} amount={pay} note={note} size={128} />
          </div>
        )}
        {lastDay === null && s.paymentLines?.length ? (
          <p className="mt-4 text-xs text-slate-600">
            <span className="font-semibold text-slate-800">How to pay: </span>
            {s.paymentLines.join(" · ")}
          </p>
        ) : null}
      </section>

      <section className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="table min-w-[560px]">
            <thead>
              <tr>
                <th>Date</th>
                <th>Particulars</th>
                <th className="num">Bill</th>
                <th className="num">{rows.some((r) => r.w) ? "Paid / let off" : "Paid"}</th>
                <th className="num">Balance</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td />
                <td className="font-medium">Opening balance</td>
                <td />
                <td />
                <td className="num">{balanceText(s.openingDue)}</td>
              </tr>
              {rows.map((r, i) => {
                const upcoming = isUpcomingRow(r, now);
                return (
                  <tr key={i} className={upcoming ? "text-slate-400" : ""}>
                    <td className="whitespace-nowrap">{r.d ? formatDate(r.d) : ""}</td>
                    <td>
                      {r.p}
                      {r.r ? <span className="text-xs text-slate-500"> · Receipt {r.r}</span> : null}
                      {upcoming ? <span className="text-xs"> (upcoming)</span> : null}
                    </td>
                    <td className="num">{r.dr ? formatMoney(r.dr) : ""}</td>
                    <td className="num">{r.cr ? formatMoney(r.cr) : ""}</td>
                    <td className="num whitespace-nowrap">
                      {r.to ? (
                        <>
                          {formatMoney(r.b)}
                          <span className="block text-xs text-emerald-700">{paidUpToLabel(r.to)}</span>
                        </>
                      ) : (
                        balanceText(r.b)
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-center text-xs text-slate-500">
        Copy of the society&apos;s books as on {formatDate(s.updatedAt)}.
        {(lastDay === null || s.updatedAt < lastDay) && " Payments made after that show once the society updates it."} For questions, contact the society
        office.
      </p>
      <div className="no-print flex justify-center">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.print()}>
          <Icon name="printer" /> Print
        </button>
      </div>
    </div>
  );
}
