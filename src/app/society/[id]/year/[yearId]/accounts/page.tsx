"use client";

import { useEffect, useMemo, useState } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { DocumentHeader } from "@/components/DocumentHeader";
import { FullReport } from "@/components/FullReport";
import { LastYearDialog } from "@/components/LastYearDialog";
import { LedgerTable, TrialBalanceTable, ledgerOf } from "@/components/LedgerTable";
import { StatementSheet } from "@/components/StatementSheet";
import { TallyExport } from "@/components/TallyExport";
import { Alert, PageHeader, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { accountInfo, isDebitNature } from "@/lib/accounts";
import { bankAccountsOf, bankIdOf, bankOpenings } from "@/lib/banks";
import { monthlyBooks } from "@/lib/books";
import { formatDate } from "@/lib/dateFormat";
import {
  type StatementsInput,
  buildFinalStatements,
  entriesUpTo,
  lastYearHeads,
  statementTable,
} from "@/lib/finalStatements";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import { type ExcelTable, fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { chartFor, useAccounts, usePreviousAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

/** "all": every part under each other, for one print. */
type View = "rp" | "ie" | "bs" | "tb" | "ledger" | "all";

const VIEWS: Array<{ id: View; label: string }> = [
  { id: "rp", label: "Receipt & Payment" },
  { id: "ie", label: "Income & Expenditure" },
  { id: "bs", label: "Balance Sheet" },
  { id: "tb", label: "Trial balance" },
  { id: "ledger", label: "Account ledger" },
];

const fromUrl = (key: string) =>
  typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(key);

const viewFromUrl = (): View => {
  const v = fromUrl("view");
  return v === "ie" || v === "bs" || v === "tb" || v === "ledger" || v === "all" ? v : "rp";
};

export default function FinalAccountsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { canEdit } = useYearAccess();
  const accounts = useAccounts(data);
  const previousAccounts = usePreviousAccounts(data);
  const chart = chartFor(data);
  const [view, setView] = useState<View>(viewFromUrl);
  const [account, setAccount] = useState<string>(() => fromUrl("account") || "bank");
  const [typingLastYear, setTypingLastYear] = useState(false);

  // The view is kept in the address, so the browser's Back leaves the full report.
  useEffect(() => {
    const onBack = () => setView(viewFromUrl());
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, []);
  const show = (next: View, id = account) => {
    window.history.replaceState(null, "", `?view=${next}${next === "ledger" ? `&account=${encodeURIComponent(id)}` : ""}`);
    setAccount(id);
    setView(next);
    window.scrollTo({ top: 0 });
  };
  const openLedger = (id: string) => show("ledger", id);

  const printAll = () => {
    window.history.pushState(null, "", "?view=all");
    // On the page first, then printed as part of the same click.
    flushSync(() => setView("all"));
    window.scrollTo({ top: 0 });
    window.print();
  };

  const input = useMemo<StatementsInput | null>(
    () =>
      accounts && data.year
        ? {
            accounts,
            previous: data.previousYear && previousAccounts ? { label: data.previousYear.year, accounts: previousAccounts } : null,
            year: data.year,
            transactions: data.transactions,
            statements: data.statements,
            demands: data.demands,
            chart,
            members: data.members,
          }
        : null,
    [accounts, previousAccounts, data.previousYear, data.year, data.transactions, data.statements, data.demands, data.members, chart],
  );
  const statements = useMemo(() => (input ? buildFinalStatements(input) : null), [input]);

  /** The bank and cash books of every month, for the full report. */
  const books = useMemo(() => {
    const range = getFinancialYearRange(data.year?.year);
    if (view !== "all" || !accounts || !range) return [];
    const entries = entriesUpTo(accounts, data.transactions);
    const openings = bankOpenings(data.year);
    const banks = bankAccountsOf(chart, entries, openings);
    return monthlyBooks({
      entries,
      banks: banks.filter((b) => banks.length === 1 || openings[b.id] || entries.some((t) => bankIdOf(t) === b.id)),
      openings,
      cashOpening: Number(data.year?.cashOpeningBalance) || 0,
      start: range.start,
      end: accounts.asOf,
    });
  }, [view, accounts, data.year, data.transactions, chart]);

  const ledger = useMemo(() => (accounts ? ledgerOf(accounts, account, chart) : null), [accounts, account, chart]);
  const accountList = useMemo(
    () =>
      accounts
        ? Array.from(accounts.balances.values())
            .map((r) => r.info)
            .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name))
        : [],
    [accounts],
  );

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error || !accounts || !input || !statements) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error || "This financial year's dates couldn't be read."}</Alert>
      </div>
    );
  }

  const asOf = formatDate(accounts.asOf);
  const fy = data.year?.year ? `FY ${data.year.year}` : "";
  const societyName = data.society.name || "Society";
  const difference = statements.bs.right.total - statements.bs.left.total;
  const lastYear = statements.ie.previous || "last year";
  const lastYearInApp = !!previousAccounts && previousAccounts.income.length + previousAccounts.expenditure.length > 0;
  const tbDebit = accounts.trial.reduce((s, t) => s + t.debit, 0);
  const tbCredit = accounts.trial.reduce((s, t) => s + t.credit, 0);

  const exportExcel = (kind: FileKind = "excel") => {
    const tables: ExcelTable[] = [
      ...[statements.rp, statements.ie, statements.bs].map((statement) => statementTable(statement, societyName)),
      {
        sheet: "Trial Balance",
        title: [societyName, `Trial balance as on ${asOf}`],
        columns: [
          { header: "Account", width: 46 },
          { header: "Group", width: 22 },
          { header: "Debit", width: 16, money: true },
          { header: "Credit", width: 16, money: true },
        ],
        rows: accounts.trial.map((t) => [t.info.name, t.info.group, t.debit || null, t.credit || null]),
        footer: [["Total", "", Math.round(tbDebit * 100) / 100, Math.round(tbCredit * 100) / 100]],
      },
    ];
    saveTables(kind, tables, fileName("Final accounts", data.society.name || "society", data.year?.year || ""));
  };

  const sheet = (title: string, body: React.ReactNode) => (
    <article className="card print-sheet p-4 sm:p-6">
      <div className="mb-4">
        <DocumentHeader society={data.society} title={title} subtitle={`${fy} · as on ${asOf}`} />
      </div>
      {body}
    </article>
  );

  if (view === "all") {
    return (
      <div className="page">
        <div className="no-print">
          <PageHeader
            title={`Full report – ${fy}`}
            description="The three statements, the trial balance, the ledger of every account, and the bank and cash books month by month. To keep it as a file, choose “Save as PDF” in the print window."
            actions={
              <>
                <button type="button" className="btn btn-secondary" onClick={() => show("rp")}>
                  <Icon name="arrowLeft" /> Back to final accounts
                </button>
                <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                  <Icon name="printer" /> Print all
                </button>
              </>
            }
          />
        </div>
        <FullReport
          society={data.society}
          yearLabel={data.year?.year || ""}
          accounts={accounts}
          chart={chart}
          statements={statements}
          books={books}
        />
      </div>
    );
  }

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="Final accounts"
          description={
            accounts.yearOver
              ? `${fy}, as on ${asOf}. Worked out from the entries, member charges, opening balances and adjustments.`
              : `${fy} isn't over: figures as on today (${asOf}). Charges for the months still to come aren't included.`
          }
          actions={
            <>
              <Link href={`${base}/setup`} className="btn btn-secondary">
                <Icon name="settings" /> Setup
              </Link>
              <button type="button" className="btn btn-secondary" onClick={() => exportExcel("word")} title="Download as a Word file">
                <Icon name="file" /> Word
              </button>
              <AutoDownload run={() => exportExcel("word")} />
              <button type="button" className="btn btn-secondary" onClick={() => exportExcel("excel")}>
                <Icon name="download" /> Excel
              </button>
              <TallyExport
                result={accounts}
                chart={chart}
                demands={data.demands}
                statements={data.statements}
                transactions={data.transactions}
                society={data.society}
                yearLabel={data.year?.year || ""}
                yearStart={getFinancialYearRange(data.year?.year)?.start ?? 0}
              />
              <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
                <Icon name="printer" /> Print this page
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={printAll}
                title="The three statements, every account's ledger, and the monthly bank and cash books in one print"
              >
                <Icon name="printer" /> Print all
              </button>
            </>
          }
        />
        <div className="mb-5 space-y-3">
          {accounts.checks.map((c, i) => (
            <Alert key={i} tone={c.tone}>
              {c.text}
            </Alert>
          ))}
        </div>
        <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 sm:flex" role="tablist" aria-label="Statement">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium last:col-span-2 ${
                view === v.id ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
              onClick={() => show(v.id)}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {view === "rp" && <StatementSheet society={data.society} statement={statements.rp} onOpen={openLedger} />}

      {view === "ie" && (
        <StatementSheet society={data.society} statement={statements.ie} onOpen={openLedger}>
          {!lastYearInApp && (
            <p className="no-print mt-3 text-sm text-slate-600">
              {data.year?.lastYearFigures
                ? `The figures of ${lastYear} were typed in. `
                : `The ${lastYear} column is empty because that year's entries aren't in the app. `}
              {canEdit && (
                <button type="button" className="link" onClick={() => setTypingLastYear(true)}>
                  {data.year?.lastYearFigures ? "Change them" : `Enter the figures of ${lastYear}`}
                </button>
              )}
            </p>
          )}
        </StatementSheet>
      )}

      {view === "bs" && (
        <StatementSheet society={data.society} statement={statements.bs} onOpen={openLedger}>
          <p className={`no-print mt-3 text-sm ${Math.abs(difference) < 0.01 ? "text-emerald-700" : "text-red-600"}`}>
            {Math.abs(difference) < 0.01
              ? "Both sides agree."
              : `The two sides differ by ${formatMoney(difference)}. Check the adjustments.`}
          </p>
        </StatementSheet>
      )}

      {view === "tb" && sheet("Trial balance", <TrialBalanceTable trial={accounts.trial} onOpen={openLedger} />)}

      {view === "ledger" && ledger && (
        <>
          <div className="no-print mb-4 max-w-md">
            <label className="label" htmlFor="ledger-account">
              Account
            </label>
            <select id="ledger-account" className="input" value={account} onChange={(e) => openLedger(e.target.value)}>
              {accountList.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.group})
                </option>
              ))}
            </select>
          </div>
          {sheet(
            `Ledger: ${accountInfo(account, chart).name}`,
            <>
              <LedgerTable ledger={ledger} />
              <p className="mt-2 text-xs text-slate-500">
                Dr = debit balance ({isDebitNature(accountInfo(account, chart).type) ? "normal for this account" : "unusual for this account"}), Cr = credit balance.
              </p>
            </>,
          )}
        </>
      )}

      {typingLastYear && (
        <LastYearDialog
          societyId={societyId}
          yearId={yearId}
          label={lastYear}
          heads={lastYearHeads(input)}
          figures={data.year?.lastYearFigures}
          onClose={() => setTypingLastYear(false)}
          onSaved={() => {
            setTypingLastYear(false);
            data.reload();
          }}
        />
      )}
    </div>
  );
}
