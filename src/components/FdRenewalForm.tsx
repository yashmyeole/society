"use client";

import { useState } from "react";
import { DatePicker } from "@/components/DatePicker";
import { Alert, Field } from "@/components/ui";
import {
  type ChartConfig,
  FD_HEADS,
  type FixedDeposit,
  type Journal,
  type OpeningBalanceItem,
  accountInfo,
  fdInterestBetween,
  fdValue,
} from "@/lib/accounts";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { farMoreThanRate } from "@/lib/fdClosing";
import { interestWithoutName } from "@/lib/fdInterest";
import { type RenewalForm, addedToRenewal, renewalProblem, renewalUpdates } from "@/lib/fdRenewal";
import { formatMoney } from "@/lib/format";
import { highRateQuestion } from "@/lib/newDeposit";
import { FD_INTEREST_HEADS, FD_RENEWAL_HEAD } from "@/lib/transactionHeads";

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
  counted: inBooks,
  opening,
  byEmail,
  onBack,
  onSaved,
}: {
  societyId: string;
  yearId: string;
  yearLabel: string;
  range: { start: number; end: number };
  chart: ChartConfig;
  /** The deposits the society held in the year (one that ended later isn't offered); empty when the register can't be changed from here. */
  fds: FixedDeposit[];
  /** The one to renew, when it was chosen already. */
  fdId?: string;
  journals?: Record<string, Omit<Journal, "id">> | null;
  /** Interest the books have added to each deposit already (countedInterest); missing: not known here. */
  counted?: Map<string, number>;
  /** The year's opening figures: last year's interest may stand there as not yet received. */
  opening?: Record<string, OpeningBalanceItem> | null;
  byEmail: string;
  onBack: () => void;
  onSaved: (interest: number) => void;
}) {
  // The register is one for all years: not the deposits made after this one.
  const inYear = held.filter((f) => f.startDate < range.end);
  const fds = inYear.filter((f) => f.status === "active");
  /** A deposit's own dates and rate, to start from. */
  const from = (fd: FixedDeposit | undefined) => ({
    date: fd && fd.maturityDate >= range.start && fd.maturityDate < range.end ? formatDate(fd.maturityDate) : "",
    amount: "",
    interest: "",
    tds: "",
    /** null: as the books have it, until it is typed. */
    counted: null as string | null,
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
  const tds = fd ? Number(form.tds) || 0 : 0;
  /** Interest the books have added to this deposit already. */
  const inTheBooks = fd ? inBooks?.get(fd.id) || 0 : 0;
  const counted = fd?.payout !== "cumulative" ? 0 : form.counted === null ? inTheBooks : round2(Number(form.counted) || 0);
  const grown = fd ? Math.max(round2(amount + tds - fd.principal - counted), 0) : 0;
  const interest = fd && !interestTyped ? (amount ? grown : 0) : round2(Number(form.interest) || 0);
  const tooMuch = fd ? farMoreThanRate(fd, parseDDMMYYYY(form.date), interest, counted) : null;
  /** Neither the old deposit nor its interest: put in from the bank. */
  const added = addedToRenewal({ fd, amount, tds, counted, interest });
  /** Interest that had built up before this year began: an earlier year may have it. */
  const before = fd ? fdInterestBetween(fd, fd.startDate, range.start) : 0;
  /** Last year's accounts have it as not yet received: that turns around by itself. */
  const waiting = round2(
    Object.values(opening || {}).reduce(
      (sum, o) => (o.account === "accruedIncome" && FD_INTEREST_HEADS.includes((o.head || "").replace(/^inc:/, "")) ? sum + (Number(o.amount) || 0) : sum),
      0,
    ),
  );
  const fund = fd?.fundId && chart.funds?.[fd.fundId] ? accountInfo(`fund:${fd.fundId}`, chart).name : "";
  /** Interest of the year already added in Adjustments, for a deposit that isn't named there. */
  const already = counted > 0 ? 0 : interestWithoutName(journals);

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
      counted,
      tds,
      amount,
      number: form.number,
      // Not asked for again when the register never had it.
      rate: form.rate.trim() === "" ? (fd && !fd.rate ? 0 : NaN) : Number(form.rate),
      maturityDate: parseDDMMYYYY(form.maturity),
    };
    const others = held.filter((f) => f.id !== fd?.id).map((f) => f.number);
    const problem = renewalProblem(values, { ...range, label: `FY ${yearLabel}` }, others);
    if (problem) {
      setError(problem);
      return;
    }
    const ask = [
      fd ? highRateQuestion(values.rate) : "",
      tooMuch !== null
        ? `At ${fd?.rate}% the old F.D. gives about ${formatMoney(tooMuch)} of interest, but this would enter ${formatMoney(interest)}. Is it the right F.D., and the right amount?`
        : "",
    ].filter(Boolean);
    if (ask.length && !window.confirm(`${ask.join("\n\n")}\n\nPress Cancel to look again, or OK if it is right.`)) return;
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
              hint={[
                !fd
                  ? "If a part of it was counted in an earlier year, leave that part out."
                  : counted > 0
                    ? `The new amount less the old one, and less ${formatMoney(counted)} that the accounts have added to this F.D. already.`
                    : inBooks !== undefined
                      ? `The new amount less the old one. The accounts have no interest of this F.D. yet, so all of it is entered.${
                          before > 0
                            ? ` About ${formatMoney(before)} of it is for the time before ${formatDate(range.start)}: if last year's accounts aren't finished, enter that part there first, in Funds & F.D.s.`
                            : ""
                        }`
                      : before > 0
                        ? `The new amount less the old one. About ${formatMoney(before)} of it is for the time before ${formatDate(range.start)}: leave that out only if last year's balance sheet has it added to the F.D.`
                        : "The new amount less the old one.",
                waiting > 0
                  ? `Last year's ${formatMoney(waiting)} “not yet received” is taken off by itself: don't leave it out.`
                  : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <input
                id="renew-interest"
                className="input"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={fd && !interestTyped ? (interest ? String(interest) : "") : form.interest}
                onChange={(e) => {
                  setInterestTyped(true);
                  change({ interest: e.target.value });
                }}
              />
            </Field>
            {fd && (
              <Field
                label="Tax the bank took off (₹)"
                htmlFor="renew-tds"
                hint="TDS on the interest, if any: the bank's paper or Form 168 (old Form 26AS) has it. It is added to the interest, and stands in the balance sheet until it is refunded."
              >
                <input
                  id="renew-tds"
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={form.tds}
                  onChange={(e) => change({ tds: e.target.value })}
                />
              </Field>
            )}
            {fd?.payout === "cumulative" && (
              <Field
                label="Interest already in the books (₹)"
                htmlFor="renew-counted"
                hint={
                  inTheBooks
                    ? "What the balance sheet has for this F.D. beyond the amount put in. Correct it if the balance sheet has another figure."
                    : "Leave it empty if the balance sheet has this F.D. with the amount put in only."
                }
              >
                <input
                  id="renew-counted"
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={form.counted ?? (inTheBooks ? String(inTheBooks) : "")}
                  onChange={(e) => change({ counted: e.target.value })}
                />
              </Field>
            )}
          </div>
          {fd && tooMuch !== null && amount > 0 && (
            <Alert tone="warning" title="Far more interest than the rate gives">
              At {fd.rate}% it comes to about {formatMoney(tooMuch)}. Is it the right F.D., and the right amount? If the society
              put more money into the new F.D., type only the interest in “Interest added to the F.D.”.
            </Alert>
          )}
          {interestTyped && added > 0 && (
            <Alert tone="info">
              {formatMoney(added)} of the new F.D. is neither the old F.D. nor its interest. If the society put it in from the
              bank, enter that too: “Add expense”, “{FD_HEADS.placed}”, {formatMoney(added)}. Leave the F.D. receipt empty there:
              the register gets it with this renewal.
            </Alert>
          )}
          {already > 0 && (
            <Alert tone="warning">
              {formatMoney(already)} of F.D. interest was added in Adjustments this year already, without naming the F.D. If it is of
              this one, it must not be entered here again.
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
