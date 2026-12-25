"use client";

import { useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { Alert, Field } from "@/components/ui";
import { type AccountsTransaction, type ChartConfig, FD_HEADS, type FixedDeposit, fdInterestBetween } from "@/lib/accounts";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { MAIN_BANK, bankAccounts } from "@/lib/banks";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { type ClosingForm, closingParts, closingProblem, closingUpdates, farMoreThanRate } from "@/lib/fdClosing";
import { formatMoney } from "@/lib/format";
import { FD_INTEREST_HEAD } from "@/lib/transactionHeads";

/**
 * A fixed deposit that ended: what the bank paid is entered once and goes to
 * the deposit and to its interest (fdClosing.ts).
 */
export function FdClosingForm({
  societyId,
  yearId,
  yearLabel,
  range,
  chart,
  fd,
  counted: inBooks,
  entries,
  ownerId,
  byEmail,
  onBack,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  yearLabel: string;
  range: { start: number; end: number };
  chart: ChartConfig;
  fd: FixedDeposit;
  /** Interest the books have added to it already. */
  counted: number;
  /** The year's entries: the money may be there already. */
  entries: AccountsTransaction[];
  /** The society's owner: every entry carries their id, whoever makes it. */
  ownerId: string;
  byEmail: string;
  onBack: () => void;
  onSaved: (summary: string) => void;
}) {
  const banks = bankAccounts(chart);
  const already = entries.filter((t) => t.transactionType === "income" && t.incomeType === FD_HEADS.closed && t.type !== "debit");
  const same = already.find((t) => Math.abs((Number(t.amount) || 0) - fd.principal) < 1);
  const [form, setForm] = useState({
    date: same ? formatDate(same.date) : fd.maturityDate >= range.start && fd.maturityDate < range.end ? formatDate(fd.maturityDate) : "",
    received: "",
    counted: inBooks ? String(inBooks) : "",
    tds: "",
    bankId: banks.length > 1 ? "" : MAIN_BANK,
  });
  const [entered, setEntered] = useState(!!same);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = (value: Partial<typeof form>) => setForm((all) => ({ ...all, ...value }));

  const values: ClosingForm = {
    fd,
    date: parseDDMMYYYY(form.date),
    received: Number(form.received) || 0,
    counted: Number(form.counted) || 0,
    tds: Number(form.tds) || 0,
    entered,
    money: { paymentMethod: "bank", bankId: form.bankId && form.bankId !== MAIN_BANK ? form.bankId : null, paymentRef: null },
  };
  const parts = closingParts(values);
  const tooMuch = entered ? null : farMoreThanRate(fd, values.date, parts.interest + values.tds, values.counted);
  const before = fdInterestBetween(fd, fd.startDate, range.start);
  const shown = !entered && values.received >= fd.principal / 2;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const problem =
      closingProblem(values, { ...range, label: `FY ${yearLabel}` }) ||
      (!entered && !form.bankId ? "Choose the bank account the money came into." : "");
    if (problem) {
      setError(problem);
      return;
    }
    if (
      tooMuch !== null &&
      !window.confirm(
        `At ${fd.rate}% this F.D. gives about ${formatMoney(tooMuch)} of interest, but this would enter ${formatMoney(parts.interest + values.tds)}.\n\nPress Cancel to look again: it may be another F.D., or a wrong amount. Press OK if it is right.`,
      )
    ) {
      return;
    }
    const { updates, summary } = closingUpdates(values, { societyId, yearId, userId: ownerId, chart, newKey, byEmail });
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: entered ? "update" : "create",
        entity: "fd",
        entityId: fd.id,
        summary,
        before: { status: fd.status, closedOn: fd.closedOn ?? null },
        after: updates,
      });
      onSaved(summary);
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  const amount = (id: string, value: string, onChange: (value: string) => void) => (
    <input
      id={id}
      className="input"
      type="number"
      min="0"
      step="0.01"
      inputMode="decimal"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );

  return (
    <form onSubmit={save} className="space-y-4">
      <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
        {[fd.bank, fd.number && `receipt no. ${fd.number}`].filter(Boolean).join(", ")} · {formatMoney(fd.principal)} ·{" "}
        {formatDate(fd.startDate)} to {formatDate(fd.maturityDate)}
      </p>
      {already.length > 0 && (
        <Alert tone="info">
          Money in &amp; out has {already.map((t) => `“${FD_HEADS.closed}” ${formatMoney(Number(t.amount) || 0)} on ${formatDate(t.date)}`).join(", ")}.
          If that is this F.D., tick the box below, so that the money isn&apos;t entered twice.
        </Alert>
      )}
      <label className="flex cursor-pointer items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" className="mt-0.5" checked={entered} onChange={(e) => setEntered(e.target.checked)} />
        The money is entered in Money in &amp; out already. Only take the F.D. off the register.
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={entered ? "Ended on" : "Money came on"} required>
          <DatePicker required value={form.date} onChange={(date) => change({ date })} />
        </Field>
        {!entered && (
          <Field label="Amount the bank paid (₹)" htmlFor="close-received" required hint="All of it, as in the passbook: the deposit and its interest.">
            {amount("close-received", form.received, (received) => change({ received }))}
          </Field>
        )}
        {!entered && banks.length > 1 && (
          <Field label="Received in bank account" htmlFor="close-bank" required>
            <select id="close-bank" className="input" value={form.bankId} onChange={(e) => change({ bankId: e.target.value })}>
              <option value="">Choose the bank</option>
              {banks.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        {!entered && (
          <Field
            label="Tax the bank took off (₹)"
            htmlFor="close-tds"
            hint="TDS on the interest, if any: the bank's paper or Form 168 (old Form 26AS) has it. The society gets it back in its tax return."
          >
            {amount("close-tds", form.tds, (tds) => change({ tds }))}
          </Field>
        )}
        {!entered && fd.payout === "cumulative" && (
          <Field
            label="Interest already in the books (₹)"
            htmlFor="close-counted"
            hint={
              inBooks
                ? "What the balance sheet has for this F.D. beyond the amount put in: it was income of earlier years."
                : `Leave it empty if the balance sheet has this F.D. with the amount put in only.${
                    before > 0
                      ? ` About ${formatMoney(before)} of the interest is for the time before ${formatDate(range.start)}: if last year's accounts aren't finished, enter that part there first, in Funds & F.D.s.`
                      : ""
                  }`
            }
          >
            {amount("close-counted", form.counted, (counted) => change({ counted }))}
          </Field>
        )}
      </div>
      {shown && (
        <Alert tone="success" title="This will be entered">
          {formatMoney(parts.deposit)} as “{FD_HEADS.closed}”: it leaves the fixed deposits in the balance sheet.{" "}
          {parts.interest > 0
            ? `${formatMoney(parts.interest)} as “${FD_INTEREST_HEAD}”: this year's income.`
            : parts.interest < 0
              ? `${formatMoney(-parts.interest)} less came back than the books have for it: the bank took back interest, so it comes off “${FD_INTEREST_HEAD}”.`
              : "No interest came with it."}
          {values.tds > 0 && ` The tax of ${formatMoney(values.tds)} is added to the interest, and stands in the balance sheet until it is refunded.`}
          {fd.fundId && chart.funds?.[fd.fundId] ? ` The interest goes to ${chart.funds[fd.fundId].name}, for which the F.D. was held.` : ""}
        </Alert>
      )}
      {shown && tooMuch !== null && (
        <Alert tone="warning" title="Far more interest than the rate gives">
          At {fd.rate}% it comes to about {formatMoney(tooMuch)}{values.counted > 0 ? " beyond what is in the books already" : ""}. Is it the
          right F.D., and the right amount?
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
