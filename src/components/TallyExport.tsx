"use client";

import { useMemo, useState } from "react";
import type { AccountsResult, ChartConfig } from "@/lib/accounts";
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
  const defaultBank = [society.bankName || "Bank account", (society.bankAccountNumber || "").slice(-4)]
    .filter(Boolean)
    .join(" ");
  const [bankLedger, setBankLedger] = useState("");
  const bankName = bankLedger.trim() || defaultBank;

  const books = useMemo(
    () =>
      open
        ? buildTallyBooks({
            result,
            chart,
            demands,
            statements,
            transactions,
            bankLedger: bankName,
            memberLedger: (st) => [formatMemberLocation(st.member).replace(/\s+/g, ""), st.member.name].filter(Boolean).join(" "),
            yearStart,
          })
        : null,
    [open, result, chart, demands, statements, transactions, bankName, yearStart],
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
            <Field label="Name of the bank ledger in Tally" htmlFor="tally-bank">
              <input
                id="tally-bank"
                className="input"
                value={bankLedger}
                placeholder={defaultBank}
                onChange={(e) => setBankLedger(e.target.value)}
              />
            </Field>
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
