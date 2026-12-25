"use client";

import { useState } from "react";
import Link from "next/link";
import { Alert } from "@/components/ui";
import type { FixedDeposit } from "@/lib/accounts";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { depositName } from "@/lib/fdInterest";
import { type EnteredWithEnd, reopenUpdates } from "@/lib/fdReopen";
import { formatMoney } from "@/lib/format";

/** “Closed” or “Renew” was pressed by mistake: the deposit is open again, and what was entered with it goes, if wanted. */
export function FdReopenForm({
  societyId,
  yearId,
  fd,
  found,
  elsewhere,
  onBack,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  fd: FixedDeposit;
  found: EnteredWithEnd;
  /** The year it ended in, when that isn't the one on screen: its entries aren't seen here. */
  elsewhere: { label: string; href: string } | null;
  onBack: () => void;
  onSaved: (summary: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const next = found.renewedAs;
  const items = [
    ...found.entries.map((t) => `${t.incomeType}: ${formatMoney(t.amount)} on ${formatDate(t.date)}, in Money in & out`),
    ...found.journals.map((j) => `${j.narration}: ${formatMoney((j.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0))}, in Adjustments`),
    ...(next ? [`The new F.D. ${depositName(next)}, ${formatMoney(next.principal)}, in the register`] : []),
  ];

  const save = async (takeOut: boolean) => {
    const updates = reopenUpdates(fd, found, { societyId, yearId, takeOut });
    const summary = `F.D. ${depositName(fd)} is open again${takeOut ? ", and what was entered when it ended is taken out" : ""}`;
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "restore",
        entity: "fd",
        entityId: fd.id,
        summary,
        before: { fd, ...(takeOut ? found : {}) },
        after: updates,
      });
      onSaved(summary);
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
        {depositName(fd)} · {formatMoney(fd.principal)} · {formatDate(fd.startDate)} to {formatDate(fd.maturityDate)}
        {fd.closedOn ? ` · marked as ended on ${formatDate(fd.closedOn)}` : ""}
      </p>
      {elsewhere ? (
        <Alert tone="info">
          It ended in FY {elsewhere.label}, and what was entered with it is in that year. Open it again there:{" "}
          <Link className="link" href={elsewhere.href}>
            Funds &amp; FDs of FY {elsewhere.label}
          </Link>
          .
        </Alert>
      ) : next?.status === "closed" ? (
        <Alert tone="warning">
          The F.D. that took its place, {depositName(next)}, has ended itself. Open that one again first.
        </Alert>
      ) : items.length > 0 ? (
        <div className="text-sm text-slate-700">
          <p className="font-medium text-slate-900">This was entered when it ended:</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {items.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
          <p className="mt-3">
            If the F.D. hasn&apos;t ended, take {items.length === 1 ? "it" : "them"} out too.
            {!next && " Keep them only if the money did come, from another F.D."}
          </p>
        </div>
      ) : (
        <p className="text-sm text-slate-600">
          The F.D. is held again from the day it was made. No entry was made with it. If its money was entered by hand, take it out in Money in
          &amp; out.
        </p>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          Back
        </button>
        {!elsewhere && next?.status !== "closed" && (
          <>
            {items.length > 0 && !next && (
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => save(false)}>
                Open again, keep the entries
              </button>
            )}
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => save(items.length > 0)}>
              {busy ? "Saving…" : items.length > 0 ? "Open again and take them out" : "Open again"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
