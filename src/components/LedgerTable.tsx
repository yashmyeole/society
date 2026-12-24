import type { ReactNode } from "react";
import { type AccountsResult, type ChartConfig, accountLedger } from "@/lib/accounts";
import { isBankLedger } from "@/lib/banks";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";

/** "₹500.00 Dr" for a debit balance, "Cr" for a credit one. */
function drCr(n: number) {
  if (Math.abs(n) < 0.005) return "Nil";
  return `${formatMoney(Math.abs(n))} ${n > 0 ? "Dr" : "Cr"}`;
}

export interface LedgerLine {
  date: string;
  text: string;
  /** Second line, e.g. the account on the other side. */
  detail?: string;
  debit: number;
  credit: number;
  balance: number;
}

interface Ledger {
  opening: number;
  lines: LedgerLine[];
  closing: number;
  /** Cash or a bank account: a debit is money received, a credit money paid. */
  money?: boolean;
}

/** The society's cash or one of its bank accounts. */
export const isMoneyAccount = (account: string) => account === "cash" || isBankLedger(account);

/** Every entry of an account. */
export function ledgerOf(accounts: AccountsResult, account: string, chart?: ChartConfig): Ledger {
  const { opening, rows, closing } = accountLedger(accounts, account, chart);
  return {
    opening,
    closing,
    money: isMoneyAccount(account),
    lines: rows.map((r) => ({
      date: formatDate(r.posting.date),
      text: r.posting.narration,
      detail: r.others.length ? `${r.debit ? "from" : "to"} ${r.others.join(", ")}` : undefined,
      debit: r.debit,
      credit: r.credit,
      balance: r.balance,
    })),
  };
}

/** The ledger of one account: opening balance, entries, closing balance. */
export function LedgerTable({
  title,
  ledger: { opening, lines, closing, money },
}: {
  /** Name of the account, repeated on every page it takes in print. */
  title?: ReactNode;
  ledger: Ledger;
}) {
  const balanceRow = (label: string, amount: number, last = false) => (
    <tr className={last ? "closing border-t-2 border-slate-800 font-semibold" : ""}>
      <td />
      <td className="font-medium">{label}</td>
      <td />
      <td />
      <td className="num">{drCr(amount)}</td>
    </tr>
  );
  return (
    <div className="overflow-x-auto print:overflow-visible">
      <table className="table book text-sm">
        <colgroup>
          <col className="col-date" />
          <col />
          <col className="col-money" />
          <col className="col-money" />
          <col className="col-balance" />
        </colgroup>
        <thead>
          {title && (
            <tr>
              <th colSpan={5} className="table-title">
                {title}
              </th>
            </tr>
          )}
          <tr>
            <th>Date</th>
            <th className="w-1/2">Particulars</th>
            {/* In plain words where many expect the opposite, as in a bank's passbook. */}
            <th className="num">{money ? "Received (Dr)" : "Debit"}</th>
            <th className="num">{money ? "Paid (Cr)" : "Credit"}</th>
            <th className="num">Balance</th>
          </tr>
        </thead>
        <tbody>
          {balanceRow("Opening balance", opening)}
          {lines.map((line, i) => (
            <tr key={i}>
              <td className="whitespace-nowrap">{line.date}</td>
              <td>
                {line.text}
                {line.detail && (
                  // On paper on the same line, to save pages.
                  <>
                    <span className="hidden print:inline">, </span>
                    <span className="block text-xs text-slate-500 print:inline print:[font-size:inherit]">{line.detail}</span>
                  </>
                )}
              </td>
              <td className="num">{line.debit ? formatMoney(line.debit) : ""}</td>
              <td className="num">{line.credit ? formatMoney(line.credit) : ""}</td>
              <td className="num">{drCr(line.balance)}</td>
            </tr>
          ))}
          {balanceRow("Closing balance", closing, true)}
        </tbody>
      </table>
    </div>
  );
}

/** Every account's closing balance; debits and credits come to the same total. */
export function TrialBalanceTable({ trial, onOpen }: { trial: AccountsResult["trial"]; onOpen?: (account: string) => void }) {
  const total = (side: "debit" | "credit") => trial.reduce((s, t) => s + t[side], 0);
  return (
    <div className="overflow-x-auto print:overflow-visible">
      <table className="table text-sm">
        <thead>
          <tr>
            <th>Account</th>
            <th>Group</th>
            <th className="num">Debit</th>
            <th className="num">Credit</th>
          </tr>
        </thead>
        <tbody>
          {trial.map((t) => (
            <tr key={`${t.info.id}:${t.info.name}`}>
              <td>
                {onOpen ? (
                  <button type="button" className="text-left hover:underline" onClick={() => onOpen(t.info.id)}>
                    {t.info.name}
                  </button>
                ) : (
                  t.info.name
                )}
              </td>
              <td className="text-slate-500">{t.info.group}</td>
              <td className="num">{t.debit ? formatMoney(t.debit) : ""}</td>
              <td className="num">{t.credit ? formatMoney(t.credit) : ""}</td>
            </tr>
          ))}
          <tr className="closing border-t-2 border-slate-800 font-semibold">
            <td>Total</td>
            <td />
            <td className="num">{formatMoney(total("debit"))}</td>
            <td className="num">{formatMoney(total("credit"))}</td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}
