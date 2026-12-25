"use client";

import { useState } from "react";
import { Alert, Field } from "@/components/ui";
import { type ChartConfig, accountInfo } from "@/lib/accounts";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { type DepositInterest, depositName, interestJournals } from "@/lib/fdInterest";
import { formatMoney } from "@/lib/format";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

/**
 * The year's interest that stayed in the fixed deposits, one by one: worked
 * out from the rate, or as the bank's certificate has it, with the tax.
 */
export function FdInterestForm({
  societyId,
  yearId,
  yearLabel,
  lastDay,
  lines,
  chart,
  byEmail,
  onBack,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  yearLabel: string;
  /** 31 March: the entries' date. */
  lastDay: number;
  /** The deposits whose interest isn't entered yet. */
  lines: DepositInterest[];
  chart: ChartConfig;
  byEmail: string;
  onBack: () => void;
  onSaved: (summary: string) => void;
}) {
  const [typed, setTyped] = useState<Record<string, { interest: string; tds: string }>>(() =>
    Object.fromEntries(lines.map((l) => [l.fd.id, { interest: l.atEnd ? "" : String(l.amount), tds: "" }])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rows = lines.map((l) => ({
    ...l,
    interest: round2(Number(typed[l.fd.id]?.interest) || 0),
    tds: round2(Number(typed[l.fd.id]?.tds) || 0),
  }));
  const interest = round2(rows.reduce((s, r) => s + r.interest, 0));
  const tds = round2(rows.reduce((s, r) => s + r.tds, 0));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const wrong = rows.find((r) => r.interest < 0 || r.tds < 0 || r.tds > r.interest);
    if (wrong) {
      setError(`F.D. ${depositName(wrong.fd)}: the tax can't be more than the interest, and no amount less than zero.`);
      return;
    }
    if (!interest) {
      setError("Enter the interest of at least one F.D.");
      return;
    }
    const high = rows.filter((r) => r.interest > r.amount * 1.5 && r.interest - r.amount > 100);
    if (
      high.length &&
      !window.confirm(
        `${high.map((r) => `F.D. ${depositName(r.fd)}: ${formatMoney(r.interest)}, but ${r.fd.rate}% gives about ${formatMoney(r.amount)}`).join("\n")}\n\nPress Cancel to look again, or OK if it is right.`,
      )
    ) {
      return;
    }
    const path = `financialYears/${yearId}/journals`;
    const updates = Object.fromEntries(interestJournals(rows, lastDay, byEmail).map((j) => [`${path}/${newKey(path)}`, j]));
    const summary = `Interest added to F.D.s in FY ${yearLabel}: ${formatMoney(interest)}${tds ? `, tax taken off ${formatMoney(tds)}` : ""}`;
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, { societyId, yearId, action: "create", entity: "journal", summary, after: updates });
      onSaved(summary);
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  const amount = (id: string, key: "interest" | "tds") => (
    <input
      id={`${key}-${id}`}
      className="input"
      type="number"
      min="0"
      step="0.01"
      inputMode="decimal"
      value={typed[id]?.[key] ?? ""}
      onChange={(e) => setTyped((all) => ({ ...all, [id]: { ...all[id], [key]: e.target.value } }))}
    />
  );

  return (
    <form onSubmit={save} className="space-y-4">
      <p className="text-sm text-slate-600">
        Worked out from each F.D.&apos;s rate. If you have the bank&apos;s interest certificate, type its figures instead. Empty a box to
        leave that F.D. out.
      </p>
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.fd.id} className="card-muted space-y-3 p-4">
            <p className="text-sm">
              <span className="font-semibold text-slate-900">{depositName(r.fd) || "Fixed deposit"}</span>
              <span className="block text-slate-600">
                {formatMoney(r.fd.principal)} at {r.fd.rate}%, {formatDate(r.fd.startDate)} to {formatDate(r.fd.maturityDate)}
                {r.account.startsWith("fund:") ? `. The interest goes to the ${accountInfo(r.account, chart).name}.` : ""}
              </span>
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Interest before tax (₹)" htmlFor={`interest-${r.fd.id}`} hint={`The rate gives about ${formatMoney(r.amount)}.${
                  r.atEnd ? ` This F.D. ended on ${formatDate(r.fd.closedOn as number)}: leave it empty if all its interest was entered then.` : ""
                }`}>
                {amount(r.fd.id, "interest")}
              </Field>
              <Field label="Tax the bank took off (₹)" htmlFor={`tds-${r.fd.id}`} hint="TDS, if any.">
                {amount(r.fd.id, "tds")}
              </Field>
            </div>
          </li>
        ))}
      </ul>
      {interest > 0 && (
        <Alert tone="success" title="This will be entered">
          {formatMoney(interest)} of interest, dated {formatDate(lastDay)}; {formatMoney(round2(interest - tds))} is added to the fixed deposits
          in the balance sheet{tds > 0 ? `, and ${formatMoney(tds)} stands there as tax to come back` : ""}. No money came in, so it isn&apos;t in
          the cash or the bank book.
        </Alert>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          Back
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
