"use client";

import { useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { Alert, Field } from "@/components/ui";
import { type ChartConfig, type FixedDeposit, type Journal, accountInfo, fdInterestBetween, fdValue } from "@/lib/accounts";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { type RenewalForm, renewalProblem, renewalUpdates } from "@/lib/fdRenewal";
import { formatMoney } from "@/lib/format";
import { FD_RENEWAL_HEAD } from "@/lib/transactionHeads";

/** Not one of the register's deposits. */
const NOT_LISTED = "none";
const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

/**
 * A fixed deposit renewed with its interest: the interest goes to the year's
 * income without any money received (fdRenewal.ts). Opened from “Add income”
 * and from the register of deposits.
 */
export function FdRenewalForm({
  societyId,
  yearId,
  yearLabel,
  range,
  chart,
  fds: held,
  fdId = "",
  journals,
  byEmail,
  onBack,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  yearLabel: string;
  range: { start: number; end: number };
  chart: ChartConfig;
  /** The deposits the society holds; empty when the register can't be changed from here. */
  fds: FixedDeposit[];
  /** The one to renew, when it was chosen already. */
  fdId?: string;
  journals?: Record<string, Omit<Journal, "id">> | null;
  byEmail: string;
  onBack: () => void;
  onSaved: (interest: number) => void;
}) {
  // The register is one for all years: not the deposits made after this one.
  const fds = held.filter((f) => f.startDate < range.end);
  /** A deposit's own dates and rate, to start from. */
  const from = (fd: FixedDeposit | undefined) => ({
    date: fd && fd.maturityDate >= range.start && fd.maturityDate < range.end ? formatDate(fd.maturityDate) : "",
    amount: "",
    interest: "",
    number: "",
    rate: fd?.rate ? String(fd.rate) : "",
    maturity: "",
  });
  const [chosen, setChosen] = useState(fdId || (fds.length ? "" : NOT_LISTED));
  const [form, setForm] = useState(() => from(fds.find((f) => f.id === fdId)));
  /** The interest follows the two amounts until it is typed. */
  const [interestTyped, setInterestTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const fd = fds.find((f) => f.id === chosen) || null;
  const amount = Number(form.amount) || 0;
  const grown = fd ? Math.max(round2(amount - fd.principal), 0) : 0;
  const interest = fd && !interestTyped ? grown : round2(Number(form.interest) || 0);
  /** Interest that had built up before this year began: an earlier year may have it. */
  const before = fd ? fdInterestBetween(fd, fd.startDate, range.start) : 0;
  const fund = fd?.fundId && chart.funds?.[fd.fundId] ? accountInfo(`fund:${fd.fundId}`, chart).name : "";
  /** Interest of the year already added in Adjustments. */
  const already = round2(
    Object.values(journals || {})
      .filter((j) => j.preset === "fd-interest")
      .reduce((sum, j) => (j.lines || []).reduce((s, l) => s + (l.account === "investments" ? Number(l.debit) || 0 : 0), sum), 0),
  );

  const change = (value: Partial<typeof form>) => setForm((all) => ({ ...all, ...value }));

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chosen) {
      setError("Choose the F.D. that was renewed.");
      return;
    }
    const values: RenewalForm = {
      fd,
      date: parseDDMMYYYY(form.date),
      interest,
      amount,
      number: form.number,
      // Not asked for again when the register never had it.
      rate: form.rate.trim() === "" ? (fd && !fd.rate ? 0 : NaN) : Number(form.rate),
      maturityDate: parseDDMMYYYY(form.maturity),
    };
    const problem = renewalProblem(values, { ...range, label: `FY ${yearLabel}` });
    if (problem) {
      setError(problem);
      return;
    }
    const { updates, summary } = renewalUpdates(values, { societyId, yearId, chart, newKey, byEmail });
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "create",
        entity: fd ? "fd" : "journal",
        entityId: fd?.id,
        summary,
        after: updates,
      });
      onSaved(interest);
    } catch (err) {
      setError(saveErrorMessage(err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-4">
      <Alert tone="info">
        The interest stayed in the F.D., so no money came into the cash or the bank account and there is no receipt. It is
        counted {fund ? `in the ${fund}` : `as this year's income, under “${FD_RENEWAL_HEAD}”,`} and added to the fixed deposits
        in the balance sheet.
      </Alert>
      {fds.length > 0 && (
        <Field label="Which F.D. was renewed?" htmlFor="renew-fd" required>
          <select
            id="renew-fd"
            className="input"
            value={chosen}
            onChange={(e) => {
              setChosen(e.target.value);
              setForm(from(fds.find((f) => f.id === e.target.value)));
              setInterestTyped(false);
              setError("");
            }}
          >
            <option value="">Choose…</option>
            {fds.map((f) => (
              <option key={f.id} value={f.id}>
                {[f.bank, f.number].filter(Boolean).join(" ")} – {formatMoney(f.principal)}, matures {formatDate(f.maturityDate)}
              </option>
            ))}
            <option value={NOT_LISTED}>It isn&apos;t in the F.D. register</option>
          </select>
        </Field>
      )}
      {chosen && (
        <>
          <Field label="Renewed on" required>
            <DatePicker required value={form.date} onChange={(date) => change({ date })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            {fd && (
              <Field
                label="Amount of the new F.D. (₹)"
                htmlFor="renew-amount"
                required
                hint={`The old one was ${formatMoney(fd.principal)}${
                  fd.payout === "cumulative" && fd.rate ? `; at ${fd.rate}% it comes to about ${formatMoney(fdValue(fd, fd.maturityDate))}` : ""
                }.`}
              >
                <input
                  id="renew-amount"
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={form.amount}
                  onChange={(e) => change({ amount: e.target.value })}
                />
              </Field>
            )}
            <Field
              label="Interest added to the F.D. (₹)"
              htmlFor="renew-interest"
              required
              hint={
                fd
                  ? `The new amount less the old one. ${
                      before > 0
                        ? `About ${formatMoney(before)} of it is for the time before ${formatDate(range.start)}: leave that out if last year's accounts have it already.`
                        : "If a part of it was counted in an earlier year, leave that part out."
                    }`
                  : "If a part of it was counted in an earlier year, leave that part out."
              }
            >
              <input
                id="renew-interest"
                className="input"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={fd && !interestTyped ? (grown ? String(grown) : "") : form.interest}
                onChange={(e) => {
                  setInterestTyped(true);
                  change({ interest: e.target.value });
                }}
              />
            </Field>
          </div>
          {already > 0 && (
            <Alert tone="warning">
              {formatMoney(already)} of F.D. interest was added in Adjustments this year already. Leave out here what that
              has of this F.D.
            </Alert>
          )}
          {fd && (
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="New receipt no." htmlFor="renew-number">
                <input id="renew-number" className="input" value={form.number} onChange={(e) => change({ number: e.target.value })} />
              </Field>
              <Field label="Interest rate (%)" htmlFor="renew-rate" required={!!fd.rate}>
                <input
                  id="renew-rate"
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={form.rate}
                  onChange={(e) => change({ rate: e.target.value })}
                />
              </Field>
              <Field label="New maturity date" required>
                <DatePicker required value={form.maturity} onChange={(maturity) => change({ maturity })} />
              </Field>
            </div>
          )}
        </>
      )}
      {error && <Alert tone="danger">{error}</Alert>}
      <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
        <button type="button" className="btn btn-secondary" onClick={onBack}>
          Back
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || !chosen}>
          {busy ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
