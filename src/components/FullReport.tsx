"use client";

import { useLayoutEffect } from "react";
import { BookTable } from "@/components/BookTable";
import { DocumentHeader } from "@/components/DocumentHeader";
import { type LedgerLine, LedgerTable, TrialBalanceTable, ledgerOf } from "@/components/LedgerTable";
import { StatementSheet } from "@/components/StatementSheet";
import type { AccountsResult, ChartConfig } from "@/lib/accounts";
import { bankLedger, isBankLedger } from "@/lib/banks";
import { type Book, type MonthBooks, monthEnd, monthStart } from "@/lib/books";
import { formatDate } from "@/lib/dateFormat";
import { type Statement, type StatementId, accountsToPrint } from "@/lib/finalStatements";
import { formatMoney, monthName } from "@/lib/format";
import type { SocietyProfile } from "@/lib/society";

/** Up to this many lines a ledger or book is kept on one page. */
const KEEP_TOGETHER = 15;

const hasEntries = (m: MonthBooks) => m.cash.entries.length > 0 || m.banks.some((b) => b.book.entries.length > 0);

/**
 * Everything of a year in one document, for the auditor and the file: the
 * three statements, the trial balance, the ledger of every account, and the
 * bank and cash books month by month.
 */
export function FullReport({
  society,
  yearLabel,
  accounts,
  chart,
  statements,
  books,
}: {
  society: SocietyProfile;
  yearLabel: string;
  accounts: AccountsResult;
  chart: ChartConfig;
  statements: Record<StatementId, Statement>;
  books: MonthBooks[];
}) {
  // "Save as PDF" suggests the page's title as the file's name.
  useLayoutEffect(() => {
    const before = document.title;
    document.title = [society.name, "Year-end report", yearLabel].filter(Boolean).join(" - ");
    return () => {
      document.title = before;
    };
  }, [society.name, yearLabel]);

  const fy = `FY ${yearLabel}`;
  const several = books.some((m) => m.banks.length > 1);

  // Every bank and cash entry is in the monthly books, so their ledgers only give each month's total.
  const monthTotals = (account: string): LedgerLine[] =>
    books.flatMap((m) => {
      const book = account === "cash" ? m.cash : m.banks.find((b) => bankLedger(b.bank.id) === account)?.book;
      if (!book) return [];
      return {
        date: formatDate(accounts.yearOver ? monthEnd(m.month) : Math.min(monthEnd(m.month), accounts.asOf)),
        text: monthName(monthStart(m.month)),
        debit: book.income,
        credit: book.expense,
        balance: book.closing,
      };
    });
  const ledgers = accountsToPrint(accounts).map((info) => {
    const ledger = ledgerOf(accounts, info.id, chart);
    const monthly = info.id === "cash" || isBankLedger(info.id);
    return {
      id: info.id,
      name: info.name,
      note: monthly
        ? `received (debit) and paid (credit) in each month; the entries are in the ${info.id === "cash" ? "cash" : "bank"} book`
        : info.group,
      ledger: monthly ? { ...ledger, lines: monthTotals(info.id) } : ledger,
    };
  });

  return (
    <div className="report space-y-6">
      <StatementSheet society={society} statement={statements.rp} />
      <StatementSheet society={society} statement={statements.ie} />
      <StatementSheet society={society} statement={statements.bs} />

      <article className="card print-part p-4 sm:p-6">
        <DocumentHeader society={society} title="Trial balance" subtitle={`${fy} · as on ${formatDate(accounts.asOf)}`} />
        <div className="mt-4">
          <TrialBalanceTable trial={accounts.trial} />
        </div>
      </article>

      <article className="card print-part p-4 sm:p-6">
        <DocumentHeader society={society} title="Account ledgers" subtitle={`${fy} · ${ledgers.length} accounts`} />
        <div className="mt-4 space-y-6">
          {ledgers.map((l) => (
            <section key={l.id} className={l.ledger.lines.length <= KEEP_TOGETHER ? "print-keep" : ""}>
              <LedgerTable
                title={
                  <>
                    {l.name} <span className="text-xs font-normal text-slate-500">– {l.note}</span>
                  </>
                }
                ledger={l.ledger}
              />
            </section>
          ))}
        </div>
      </article>

      {books.filter(hasEntries).map((m) => (
        <article key={m.month} className="card print-part p-4 sm:p-6">
          <DocumentHeader society={society} title={monthName(monthStart(m.month))} subtitle={`Bank and cash books · ${fy}`} />
          <div className="mt-4 space-y-6">
            {m.banks.map(({ bank, book }) => (
              <MonthBook key={bank.id} title={several ? `Bank book – ${bank.name}` : "Bank book"} book={book} />
            ))}
            <MonthBook title="Cash book" book={m.cash} />
          </div>
        </article>
      ))}
    </div>
  );
}

function MonthBook({ title, book }: { title: string; book: Book }) {
  if (!book.entries.length) {
    return (
      <p className="text-sm text-slate-700">
        <span className="font-semibold text-slate-900">{title}:</span> no entries this month, balance {formatMoney(book.closing)}.
      </p>
    );
  }
  return (
    <section className={book.entries.length <= KEEP_TOGETHER ? "print-keep" : ""}>
      {/* Not "debit" and "credit": the ledgers before it use them the other way round. */}
      <BookTable title={title} book={book} emptyText="" moneyOut="Paid" moneyIn="Received" />
    </section>
  );
}
