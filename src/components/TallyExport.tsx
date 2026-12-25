"use client";

import { useMemo, useState } from "react";
import type { AccountsResult, ChartConfig } from "@/lib/accounts";
import { bankAccounts, bankLedger } from "@/lib/banks";
import { bankOfBooks } from "@/lib/lockedYear";
import { type DemandHead, type MemberStatement, formatMemberLocation } from "@/lib/memberDues";
import { buildTallyBooks, tallyMastersXml, tallyVouchersXml } from "@/lib/tally";
import { Modal } from "@/components/Modal";
import { Icon } from "@/components/Icon";
import { Alert, Field } from "@/components/ui";

function download(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/xml" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

/** Ledgers and vouchers of the year as Tally XML. */
export function TallyExport({
  result,
  chart,
  demands,
  statements,
  transactions,
  society,
  yearLabel,
  yearStart,
}: {
  result: AccountsResult;
  chart?: ChartConfig;
  demands: DemandHead[];
  statements: Map<string, MemberStatement>;
  transactions: Array<{ id: string; receiptNumber?: string; chequeNumber?: string; type?: string; transactionType: string }>;
  society: { name?: string; bankName?: string; bankAccountNumber?: string };
  yearLabel: string;
  yearStart: number;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState<Record<string, string>>({});
  // One bank ledger in Tally, or one for each bank account these books use.
  const banks = useMemo(() => {
    const all = bankAccounts(chart);
    const suggested = (name: string, number: string) => [name, number.slice(-4)].filter(Boolean).join(" ");
    if (all.length === 1) {
      const { bankName, bankAccountNumber } = bankOfBooks(chart, society);
      return [
        {
          account: bankLedger(all[0].id),
          label: "Name of the bank ledger in Tally",
          suggested: suggested(bankName || "Bank account", bankAccountNumber || ""),
        },
      ];
    }
    return all
      .map((b) => ({
        account: bankLedger(b.id),
        label: `Name of the ledger in Tally for ${b.name}`,
        suggested: suggested(b.name, b.number),
      }))
      .filter((b) => result.balances.has(b.account));
  }, [chart, result, society]);

  const books = useMemo(
    () =>
      open
        ? buildTallyBooks({
            result,
            chart,
            demands,
            statements,
            transactions,
            bankLedgers: Object.fromEntries(banks.map((b) => [b.account, typed[b.account]?.trim() || b.suggested])),
            memberLedger: (st) => [formatMemberLocation(st.member).replace(/\s+/g, ""), st.member.name].filter(Boolean).join(" "),
            yearStart,
          })
        : null,
    [open, result, chart, demands, statements, transactions, banks, typed, yearStart],
  );
  const base = `${society.name || "Society"} FY ${yearLabel}`.replace(/[\\/:*?"<>|]+/g, " ");

  return (
    <>
      <button type="button" className="btn btn-secondary" onClick={() => setOpen(true)}>
        <Icon name="download" /> Tally
      </button>
      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title="Export to Tally"
        description="For TallyPrime or Tally.ERP 9. Create the company in Tally with the financial year starting 1 April first."
      >
        {books && (
          <div className="space-y-4">
            {banks.map((b) => (
              <Field key={b.account} label={b.label} htmlFor={`tally-${b.account}`}>
                <input
                  id={`tally-${b.account}`}
                  className="input"
                  value={typed[b.account] || ""}
                  placeholder={b.suggested}
                  onChange={(e) => setTyped({ ...typed, [b.account]: e.target.value })}
                />
              </Field>
            ))}
            <ol className="list-decimal space-y-3 pl-5 text-sm text-slate-700">
              <li>
                <p>
                  <span className="font-medium">Ledgers</span> – {books.ledgers.length} ledgers with opening balances, one per
                  member under Sundry Debtors. In Tally: Import → Masters.
                </p>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm mt-1"
                  onClick={() => download(tallyMastersXml(books), `${base} – 1 ledgers.xml`)}
                >
                  <Icon name="download" /> Ledgers
                </button>
              </li>
              <li>
                <p>
                  <span className="font-medium">Vouchers</span> – {books.vouchers.length} receipts, payments and journals
                  (bills are one journal per month and head). In Tally: Import → Transactions.
                </p>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm mt-1"
                  onClick={() => download(tallyVouchersXml(books), `${base} – 2 vouchers.xml`)}
                >
                  <Icon name="download" /> Vouchers
                </button>
              </li>
            </ol>
            {books.warnings.map((w, i) => (
              <Alert key={i} tone="warning">
                {w}
              </Alert>
            ))}
            <p className="text-xs text-slate-500">
              {result.yearOver ? "The whole year" : "Entries up to today"} is exported, matching the trial balance here.
              Import into an empty company, or one without these vouchers, so nothing is counted twice.
            </p>
          </div>
        )}
      </Modal>
    </>
  );
}
