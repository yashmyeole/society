"use client";

import { DatePicker } from "@/components/DatePicker";
import { Field } from "@/components/ui";
import { type FundDef, RESERVE_FUND, isOwnReserveFund } from "@/lib/accounts";
import { type NewDeposit, highRateQuestion } from "@/lib/newDeposit";

/** What an F.D. receipt says, besides the amount. The rate as typed. */
export type DepositDetails = Omit<NewDeposit, "amount" | "rate"> & { rate: string };
export const BLANK_DEPOSIT: DepositDetails = { number: "", bank: "", start: "", maturity: "", rate: "", payout: "", fundId: null };

/** With money put into a fixed deposit: its receipt, for the F.D. register and the balance sheet. */
export function DepositFields({
  value,
  date,
  funds,
  onChange,
}: {
  value: DepositDetails;
  /** The date of the entry: the deposit usually begins on it. */
  date: string;
  /** The society's funds: the deposit may be held for one. */
  funds?: Record<string, FundDef> | null;
  onChange: (value: DepositDetails) => void;
}) {
  const change = (more: Partial<DepositDetails>) => onChange({ ...value, ...more });
  return (
    <fieldset className="card-muted space-y-4 p-4">
      <legend className="sr-only">F.D. receipt</legend>
      <div>
        <p className="text-sm font-semibold text-slate-900">F.D. receipt</p>
        <p className="mt-1 text-xs text-slate-500">
          Copy it from the bank&apos;s receipt. The balance sheet then prints the receipt number and dates, and the F.D. is added to
          the F.D. register too. Leave it empty if the F.D. is in the register already.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Receipt no." htmlFor="deposit-number">
          <input id="deposit-number" className="input" maxLength={40} value={value.number} onChange={(e) => change({ number: e.target.value })} />
        </Field>
        <Field label="Bank" htmlFor="deposit-bank">
          <input id="deposit-bank" className="input" maxLength={80} value={value.bank} onChange={(e) => change({ bank: e.target.value })} />
        </Field>
        <Field label="From">
          <DatePicker value={value.start || date} onChange={(start) => change({ start })} />
        </Field>
        <Field label="To (matures on)">
          <DatePicker value={value.maturity} onChange={(maturity) => change({ maturity })} />
        </Field>
        <Field label="Interest (% a year)" htmlFor="deposit-rate" hint={highRateQuestion(Number(value.rate) || 0) || "Without it no interest is worked out."}>
          <input
            id="deposit-rate"
            className="input"
            type="number"
            inputMode="decimal"
            min="0"
            max="100"
            step="0.01"
            value={value.rate}
            onChange={(e) => change({ rate: e.target.value })}
          />
        </Field>
        <Field label="Where does the interest go?" htmlFor="deposit-payout">
          <select
            id="deposit-payout"
            className="input"
            value={value.payout || ""}
            onChange={(e) => change({ payout: e.target.value as DepositDetails["payout"] })}
          >
            <option value="">Choose…</option>
            <option value="cumulative">It is added to the F.D. and comes at the end</option>
            <option value="payout">It is paid into the bank account, e.g. every quarter</option>
          </select>
        </Field>
        <Field label="Held for fund" htmlFor="deposit-fund" hint="Only if the money of a fund is kept in this F.D.">
          <select id="deposit-fund" className="input" value={value.fundId || ""} onChange={(e) => change({ fundId: e.target.value || null })}>
            <option value="">No particular fund</option>
            <FundOptions funds={funds} />
          </select>
        </Field>
      </div>
    </fieldset>
  );
}

/** The funds a deposit can be held for: the Reserve Fund, and those the society set up. */
export function FundOptions({ funds }: { funds?: Record<string, FundDef> | null }) {
  return (
    <>
      {!Object.values(funds || {}).some(isOwnReserveFund) && <option value={RESERVE_FUND}>Reserve Fund</option>}
      {Object.entries(funds || {}).map(([id, f]) => (
        <option key={id} value={id}>
          {f.name}
        </option>
      ))}
    </>
  );
}
