"use client";

import { type ReactNode, useLayoutEffect } from "react";
import { BookTable } from "@/components/BookTable";
import { DocumentHeader } from "@/components/DocumentHeader";
import { type LedgerLine, LedgerTable, TrialBalanceTable, isMoneyAccount, ledgerOf } from "@/components/LedgerTable";
import { PaperView } from "@/components/PaperView";
import { ReportTable } from "@/components/ReportTable";
import { NotesSheet, StatementSheet } from "@/components/StatementSheet";
import type { AccountsResult, ChartConfig } from "@/lib/accounts";
import type { AuditorDetails } from "@/lib/auditor";
import { bankLedger } from "@/lib/banks";
import { type MonthBooks, monthEnd, monthStart } from "@/lib/books";
import { formatDate } from "@/lib/dateFormat";
import { type Statement, type StatementId, accountsToPrint } from "@/lib/finalStatements";
import { formatMoney, monthName } from "@/lib/format";
import type { Paper } from "@/lib/paper";
import type { SocietyProfile } from "@/lib/society";
import type { ExcelTable } from "@/lib/tableExcel";
import { type ReportOptions, pageFootText, pagesToPrint } from "@/lib/yearEndReport";

/**
 * Up to this many lines a ledger, book or list stays in one piece when it
 * follows another on the same page.
 */
const KEEP_TOGETHER = 15;

const hasEntries = (m: MonthBooks) => m.cash.entries.length > 0 || m.banks.some((b) => b.book.entries.length > 0);

/**
 * A ledger, book, schedule or account: one piece of a part of the report.
 * `head`: whose page it is and of which part, printed on top when the piece
 * starts a page of its own, so that a sheet taken out of the file still says
 * where it belongs.
 */
function Unit({ lines, head, children }: { lines: number; head?: [society: string, part: string]; children: ReactNode }) {
  return (
    <section className={`print-unit ${lines <= KEEP_TOGETHER ? "print-keep" : ""}`}>
      {head && (
        <p className="unit-head" aria-hidden="true">
          <span>{head[0]}</span>
          <span>{head[1]}</span>
        </p>
      )}
      {children}
    </section>
  );
}

/**
 * A part of the report: starts on a new page, under the society's name.
 * `paged`: each of its pieces can start on a new page too (ledgers, books).
 */
function Part({
  society,
  title,
  subtitle,
  paged,
  children,
}: {
  society: SocietyProfile;
  title: string;
  subtitle: string;
  paged?: boolean;
  children: ReactNode;
}) {
  return (
    <article className={`card print-part p-4 sm:p-6 ${paged ? "print-paged" : ""}`}>
      <div className="print-head">
        <DocumentHeader society={society} title={title} subtitle={subtitle} />
      </div>
      <div className="mt-4 space-y-6">{children}</div>
    </article>
  );
}

/**
 * Everything of a year in one document, for the auditor and the file: the
 * three statements, the trial balance, the schedules, the members' dues,
 * the ledger of every account, and the bank and cash books month by month.
 */
export function FullReport({
  society,
  yearLabel,
  accounts,
  chart,
  statements,
  auditor,
  notes,
  books,
  schedules,
  dues,
  contribution,
  duesKinds,
  memberAccounts,
  front,
  options,
}: {
  society: SocietyProfile;
  yearLabel: string;
  accounts: AccountsResult;
  chart: ChartConfig;
  statements: Record<StatementId, Statement>;
  /** Printed under them, where the auditor signs. */
  auditor: AuditorDetails | null;
  /** Notes to the accounts, after the balance sheet. */
  notes: string[];
  books: MonthBooks[];
  /** Fixed assets, fixed deposits, funds. */
  schedules: ExcelTable[];
  /** The list of members' dues, how the year's contribution is worked out from it, what the dues are for, and each member's own account. */
  dues: ExcelTable;
  contribution: ExcelTable | null;
  duesKinds: ExcelTable | null;
  memberAccounts: ExcelTable[];
  /** The lists for the auditor, on top. */
  front: Paper[];
  options: ReportOptions;
}) {
  // "Save as PDF" suggests the page's title as the file's name.
  useLayoutEffect(() => {
    const before = document.title;
    document.title = [society.name, "Year-end report", yearLabel].filter(Boolean).join(" - ");
    return () => {
      document.title = before;
    };
  }, [society.name, yearLabel]);

  const { parts } = options;
  const name = society.name || "Society";
  const fy = `FY ${yearLabel}`;
  const asOn = `as on ${formatDate(accounts.asOf)}`;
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
  const ledgers = parts.ledgers
    ? accountsToPrint(accounts).map((info) => {
        const ledger = ledgerOf(accounts, info.id, chart);
        const monthly = isMoneyAccount(info.id);
        return {
          id: info.id,
          name: info.name,
          note: monthly
            ? `the total of each month; the entries are in the ${info.id === "cash" ? "cash" : "bank"} book`
            : info.id === "members"
              ? "money received is credited; the year's charges are entered once, on the last day"
              : info.id === "contra"
                ? "what went out of one came into the other"
                : info.group,
          ledger: monthly ? { ...ledger, lines: monthTotals(info.id) } : ledger,
        };
      })
    : [];

  // Foot of every page: whose report it is (the page number is in globals.css).
  const foot = pageFootText([society.name, `Year-end report ${fy}`].filter(Boolean).join(" · "));
  const footRule = `@bottom-left { content: "${foot}"; font-family: sans-serif; font-size: 8pt; color: #475569; }`;

  const months = parts.books ? books.filter(hasEntries) : [];
  const used = (m: MonthBooks) => [...m.banks.map((b) => b.book), m.cash].filter((b) => b.entries.length > 0);
  const sizes = [
    ...front.map((paper) => ({ pieces: [paper.lines.reduce((n, line) => n + (line.kind === "table" ? line.table.rows.length : 1), 0)] })),
    ...(parts.statements ? [statements.rp, statements.ie, statements.bs].map((s) => ({ pieces: [Math.max(s.left.rows.length, s.right.rows.length)], perPage: 66 })) : []),
    ...(parts.statements && notes.length ? [{ pieces: [notes.length] }] : []),
    ...(parts.trial ? [{ pieces: [accounts.trial.length] }] : []),
    ...(parts.schedules && schedules.length ? [{ pieces: schedules.map((t) => t.rows.length + 2) }] : []),
    ...(parts.dues && (dues.rows.length || duesKinds) ? [{ pieces: [dues, duesKinds, contribution].flatMap((t) => (t?.rows.length ? [t.rows.length + 2] : [])) }] : []),
    ...(parts.members && memberAccounts.length ? [{ pieces: memberAccounts.map((t) => t.rows.length + 1), paged: true }] : []),
    ...(ledgers.length ? [{ pieces: ledgers.map((l) => l.ledger.lines.length + 2), paged: true }] : []),
    ...months.map((m) => ({ pieces: used(m).map((b) => b.entries.length + 2), paged: true })),
  ];
  const pages = pagesToPrint(sizes, options.newPages);
  const fewest = pagesToPrint(sizes, false);

  return (
    <div className={`report space-y-6 ${options.newPages ? "report-new-pages" : ""}`}>
      <p className="no-print text-sm text-slate-600" role="status">
        <span className="font-semibold text-slate-900">
          About {pages} page{pages === 1 ? "" : "s"}
        </span>
        {pages - fewest > 4 ? `; about ${fewest} when the ledgers and books follow each other on a page.` : "."}
      </p>
      {front.map((paper) => (
        <PaperView key={paper.title} paper={paper} />
      ))}
      {parts.statements && (
        <>
          {[statements.rp, statements.ie, statements.bs].map((statement) => (
            <StatementSheet key={statement.name} society={society} statement={statement} auditor={auditor} />
          ))}
          {notes.length > 0 && <NotesSheet society={society} notes={notes} title={`Notes to the accounts · ${fy}`} auditor={auditor} />}
        </>
      )}

      {parts.trial && (
        <Part society={society} title="Trial balance" subtitle={`${fy} · ${asOn}`}>
          <TrialBalanceTable trial={accounts.trial} />
        </Part>
      )}

      {parts.schedules && schedules.length > 0 && (
        <Part society={society} title="Schedules" subtitle={`To the balance sheet · ${fy}`}>
          {schedules.map((table) => (
            <Unit key={table.sheet} lines={table.rows.length + 2}>
              <ReportTable table={table} title={table.title[1]} />
            </Unit>
          ))}
        </Part>
      )}

      {parts.dues && (dues.rows.length > 0 || duesKinds) && (
        <Part society={society} title="Members' dues" subtitle={`${fy} · ${asOn}`}>
          {dues.rows.length > 0 && (
            <Unit lines={dues.rows.length + 3}>
              <ReportTable table={dues} />
            </Unit>
          )}
          {duesKinds && (
            <Unit lines={duesKinds.rows.length + 4}>
              <ReportTable table={duesKinds} title={duesKinds.title[1]} />
            </Unit>
          )}
          {contribution && (
            <Unit lines={contribution.rows.length + 4}>
              <div className="max-w-xl">
                <ReportTable table={contribution} title={contribution.title[1]} />
              </div>
            </Unit>
          )}
        </Part>
      )}

      {parts.members && memberAccounts.length > 0 && (
        <Part society={society} title="Members' accounts" subtitle={`${fy} · ${memberAccounts.length} members`} paged>
          {memberAccounts.map((table, i) => (
            <Unit key={i} lines={table.rows.length + 1} head={[name, `Members' accounts · ${fy}`]}>
              <ReportTable table={table} title={table.title[1].replace(/^Member's account – /, "")} />
            </Unit>
          ))}
        </Part>
      )}

      {ledgers.length > 0 && (
        <Part society={society} title="Account ledgers" subtitle={`${fy} · ${ledgers.length} accounts`} paged>
          {ledgers.map((l) => (
            <Unit key={l.id} lines={l.ledger.lines.length + 2} head={[name, `Account ledgers · ${fy}`]}>
              <LedgerTable
                title={
                  <>
                    {l.name} <span className="text-xs font-normal text-slate-500">– {l.note}</span>
                  </>
                }
                ledger={l.ledger}
              />
            </Unit>
          ))}
        </Part>
      )}

      {months.map((m) => {
          const all = [
            ...m.banks.map(({ bank, book }) => ({ id: bank.id, title: several ? `Bank book – ${bank.name}` : "Bank book", book })),
            { id: "cash", title: "Cash book", book: m.cash },
          ];
          const idle = all.filter((b) => !b.book.entries.length);
          const month = monthName(monthStart(m.month));
          return (
            <Part key={m.month} society={society} title={month} subtitle={`Bank and cash books · ${fy}`} paged>
              {idle.length > 0 && (
                <div className="space-y-1 text-sm text-slate-700">
                  {idle.map((b) => (
                    <p key={b.id}>
                      <span className="font-semibold text-slate-900">{b.title}:</span> no entries this month, balance{" "}
                      {formatMoney(b.book.closing)}.
                    </p>
                  ))}
                </div>
              )}
              {all
                .filter((b) => b.book.entries.length > 0)
                .map((b) => (
                  <Unit key={b.id} lines={b.book.entries.length + 3} head={[name, `Bank and cash books · ${fy}`]}>
                    <BookTable
                      // With the month: a book can start a page of its own, or run over to the next.
                      title={
                        <>
                          {b.title} <span className="text-xs font-normal text-slate-500">– {month}</span>
                        </>
                      }
                      book={b.book}
                      emptyText=""
                    />
                  </Unit>
                ))}
            </Part>
          );
        })}

      <style>{`@media print { @page report { ${footRule} } @page report-wide { ${footRule} } }`}</style>
    </div>
  );
}
