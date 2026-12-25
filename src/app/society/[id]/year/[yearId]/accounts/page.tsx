"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { DocumentHeader } from "@/components/DocumentHeader";
import { FullReport } from "@/components/FullReport";
import { LastYearDialog } from "@/components/LastYearDialog";
import { OpeningsQuestion } from "@/components/OpeningsQuestion";
import { LedgerTable, TrialBalanceTable, isMoneyAccount, ledgerOf } from "@/components/LedgerTable";
import { AccountNotesDialog } from "@/components/AccountNotesDialog";
import { AuditorDialog } from "@/components/AuditorDialog";
import { NotesSheet, StatementSheet } from "@/components/StatementSheet";
import { TallyExport } from "@/components/TallyExport";
import { Alert, PageHeader, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import {
  type AccountsCheck,
  accountInfo,
  closingGeneralFund,
  canBeInterest,
  depositsInBooks,
  fdsHeldOn,
  fdsOfBooks,
  hasBooks,
  headKey,
  isDebitNature,
  isReserveHead,
} from "@/lib/accounts";
import { noteLines, notesTable, readyNotes } from "@/lib/accountNotes";
import { assetRegister, costsOf, purchasesInExpenses, ratesOf } from "@/lib/assets";
import { agreementPaper } from "@/lib/agreements";
import { auditIndexPaper } from "@/lib/auditFile";
import { auditorDetails } from "@/lib/auditor";
import { reconciliationsOn } from "@/lib/bankYear";
import { bankAccountsOf, bankIdOf, bankOpenings } from "@/lib/banks";
import { monthlyBooks } from "@/lib/books";
import { formatDate } from "@/lib/dateFormat";
import { interestAdded } from "@/lib/fdInterest";
import {
  type StatementsInput,
  buildFinalStatements,
  entriesUpTo,
  lastYearExpenditure,
  lastYearHeads,
  signaturePlaces,
  statementTable,
} from "@/lib/finalStatements";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import { missingProvisions, provisionLabel } from "@/lib/provisions";
import { societyRecords } from "@/lib/societyRecords";
import { type ExcelTable, fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { closesWithOpenings, notLinkedEntries, notLinkedText, openingAgainstClosing, openingsApart, openingsUnsure } from "@/lib/carryForward";
import { societyOfBooks } from "@/lib/lockedYear";
import { chartFor, useAccounts, usePreviousAccounts, usePreviousBooks, usePreviousStatements } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";
import {
  REPORT_PARTS,
  type ReportOptions,
  chargesToMembers,
  defaultReportOptions,
  memberAccountTables,
  duesKindsTable,
  membersContributionTable,
  membersDuesTable,
  membersOfYear,
  readReportOptions,
  scheduleTables,
} from "@/lib/yearEndReport";
import { duesByKind, duesInOneAmount } from "@/lib/membersContribution";

/** The choices of the full report, kept in this browser. */
const OPTIONS_KEY = "fullReportOptions";

/**
 * The print rules are written for Chrome and Edge. Safari, and every browser
 * on an iPhone or iPad (all of them are Safari inside), prints each page
 * upright and without page numbers, so the statements with last year's
 * column come out cramped. Firefox has no page numbers either and doesn't
 * keep a total with its last lines. Said on the page, because the print
 * rules cannot change it.
 */
const never = () => () => {};
const printsAs = (): "apple" | "other" | "" => {
  const vendor = navigator.vendor || "";
  // Chrome, Edge and the other browsers built on Chrome.
  return /^Google/.test(vendor) ? "" : /^Apple/.test(vendor) ? "apple" : "other";
};

function PrintHint({ className = "" }: { className?: string }) {
  const browser = useSyncExternalStore(never, printsAs, () => "" as const);
  if (!browser) return null;
  return (
    <p className={`no-print text-xs text-slate-600 ${className}`}>
      {browser === "apple" ? (
        <>
          <span className="font-medium text-slate-900">Printing from Safari, an iPhone or an iPad?</span> They print every
          page upright and leave out the page numbers. Choose “Landscape” in the print window, or print from Chrome or
          Edge on a computer: there the wide statements turn sideways by themselves and every page is numbered.
        </>
      ) : (
        <>
          <span className="font-medium text-slate-900">Printing from this browser?</span> It may leave out the page
          numbers and put a total on the page after its last lines. Chrome or Edge on a computer print the report as
          it is laid out here.
        </>
      )}
    </p>
  );
}

/** "all": every part under each other, for one print. */
type View = "rp" | "ie" | "bs" | "tb" | "ledger" | "all";

const VIEWS: Array<{ id: View; label: string }> = [
  { id: "rp", label: "Receipt & Payment" },
  { id: "ie", label: "Income & Expenditure" },
  { id: "bs", label: "Balance Sheet" },
  { id: "tb", label: "Trial balance" },
  { id: "ledger", label: "Account ledger" },
];

/** The pages the notices send to, as the menu calls them. */
const CHECK_PAGES: Record<NonNullable<AccountsCheck["page"]>, string> = {
  demands: "Charges & interest",
  transactions: "Money in & out",
  "last-year": "Last year's figures",
  adjustments: "Adjustments",
  heads: "Income & expense heads",
  vendors: "Vendors & TDS",
};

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
  const data = useYearData(societyId, yearId, { bank: "earlier" });
  const { canEdit } = useYearAccess();
  const accounts = useAccounts(data);
  const previousAccounts = usePreviousAccounts(data);
  const previousBooks = usePreviousBooks(data);
  const previousMembers = usePreviousStatements(data);
  const chart = chartFor(data);
  const [view, setView] = useState<View>(viewFromUrl);
  const [account, setAccount] = useState<string>(() => fromUrl("account") || "bank");
  const [typingLastYear, setTypingLastYear] = useState(false);
  const [namingAuditor, setNamingAuditor] = useState(false);
  const auditor = auditorDetails(data.year?.auditor);
  const [writingNotes, setWritingNotes] = useState(false);
  const [now] = useState(() => Date.now());
  const notes = noteLines(data.year?.accountNotes);
  const [options, setOptions] = useState<ReportOptions>(() =>
    typeof window === "undefined" ? defaultReportOptions() : readReportOptions(window.localStorage.getItem(OPTIONS_KEY)),
  );
  const choose = (next: ReportOptions) => {
    setOptions(next);
    try {
      window.localStorage.setItem(OPTIONS_KEY, JSON.stringify(next));
    } catch {
      // Private browsing: the choice holds for this visit only.
    }
  };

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

  const rates = useMemo(() => ratesOf(chart, data.year, data.previousYear), [chart, data.year, data.previousYear]);
  /** A locked year keeps the deposits it was printed with. */
  const fds = useMemo(() => fdsOfBooks(chart, data.fds), [chart, data.fds]);
  /** … and the name and address. */
  const society = useMemo(() => societyOfBooks(chart, data.society), [chart, data.society]);
  const input = useMemo<StatementsInput | null>(
    () =>
      accounts && data.year
        ? {
            accounts,
            previous: previousAccounts ? { label: data.previousYear?.year || "", accounts: previousAccounts } : null,
            year: data.year,
            transactions: data.transactions,
            statements: data.statements,
            demands: data.demands,
            chart,
            rates,
            members: data.members,
            fds,
          }
        : null,
    [accounts, previousAccounts, data.previousYear, data.year, data.transactions, data.statements, data.demands, data.members, fds, chart, rates],
  );
  const statements = useMemo(() => (input ? buildFinalStatements(input) : null), [input]);

  const { transactions, previousTransactions, earlierYears } = data;
  /** What goes with the statements: the schedules, the members' dues and each member's account. */
  const lists = useMemo(() => {
    const range = getFinancialYearRange(data.year?.year);
    if (!accounts || !range || !data.year) return null;
    const heading = { society: society.name || "Society", yearLabel: data.year.year, start: range.start, asOf: accounts.asOf };
    const members = membersOfYear(data.statements.values(), data.year.year);
    return {
      schedules: scheduleTables({
        accounts,
        chart,
        fds,
        fdInterest: interestAdded(fds, data.year, data.societyYears, chart),
        rates,
        costs: costsOf(accounts, assetRegister(accounts, chart, rates).map((a) => a.account), data.year, data.previousYear, previousAccounts),
        members: data.members,
        banks: accounts.yearOver ? reconciliationsOn({ year: data.year, transactions, previousTransactions, earlierYears }, chart, range.start, range.end - 1) : [],
        ...heading,
      }),
      dues: membersDuesTable(members, accounts.yearOver, heading, duesInOneAmount(accounts)),
      contribution: membersContributionTable(members, accounts.yearOver, heading, chargesToMembers(accounts, chart), duesInOneAmount(accounts)),
      duesKinds: duesKindsTable(duesByKind(accounts, data.statements, data.demands), heading),
      memberAccounts: view === "all" && options.parts.members ? memberAccountTables(members, heading) : [],
    };
  }, [accounts, previousAccounts, chart, rates, data.year, data.previousYear, data.societyYears, society.name, data.statements, data.demands, data.members, transactions, previousTransactions, earlierYears, fds, view, options.parts.members]);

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
  if (data.error || !accounts || !input || !statements || !lists) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error || "This financial year's dates couldn't be read."}</Alert>
      </div>
    );
  }

  const asOf = formatDate(accounts.asOf);
  const fy = data.year?.year ? `FY ${data.year.year}` : "";
  const societyName = society.name || "Society";
  const difference = statements.bs.right.total - statements.bs.left.total;
  const lastYearGap = Math.abs((statements.bs.right.previousTotal || 0) - (statements.bs.left.previousTotal || 0));
  const lastYear = statements.ie.previous || "last year";
  const lastYearInApp = hasBooks(previousAccounts);
  const lastYearTyped = Object.keys(data.year?.lastYearFigures || {}).length > 0;
  const tbDebit = accounts.trial.reduce((s, t) => s + t.debit, 0);
  const tbCredit = accounts.trial.reduce((s, t) => s + t.credit, 0);
  // Locked before entrance fees and the like went to the Reserve Fund: still income here, as audited.
  const asAudited =
    chart.defaults === 1 && accounts.income.filter((l) => isReserveHead(l.label) && !chart.heads?.[headKey("income", l.label)]);
  const notDepreciated = accounts.yearOver ? assetRegister(accounts, chart, rates).filter((a) => a.worked > 0 && a.depreciation < 0.005) : [];
  const notProvided =
    accounts.yearOver && canEdit
      ? missingProvisions(
          { chart, journals: data.year?.journals, lastYear: lastYearExpenditure(input), opening: data.year?.openingBalances },
          accounts,
        )
      : [];
  const maybeBought = purchasesInExpenses(accounts, chart);
  // Fixed deposits: is each one listed by its receipt?
  const inDeposits = accounts.balances.get("investments")?.closing || 0;
  const listedDeposits = depositsInBooks(fds, accounts.asOf, inDeposits);
  const registerIsMore = !listedDeposits && fdsHeldOn(fds, accounts.asOf).length > 0;
  /** Printed with an end date that is over: what the bank did with it isn't entered. */
  const ended = (listedDeposits?.items || []).filter((i) => i.fd.maturityDate <= accounts.asOf);
  /** What isn't listed is the interest the books added to the deposits that are. */
  const restIsInterest = !!listedDeposits?.rest && canBeInterest(listedDeposits.items.map((i) => i.fd), accounts.asOf, listedDeposits.rest);
  const notListed = registerIsMore ? 0 : listedDeposits ? listedDeposits.rest : inDeposits;
  // Only once last year is over: until then it has no closing balances to start from.
  const lastYearClosed = lastYearInApp && !!previousAccounts?.yearOver;
  // The second list: cash, bank and members, from the cash book and the members' ledgers, not opening items.
  const { items: notBroughtForward, books: booksDiffer } =
    previousAccounts && lastYearClosed ? openingsApart(previousAccounts, accounts, data.year?.openingBalances, chart) : { items: [], books: [] };
  const hasOpening = Object.keys(data.year?.openingBalances || {}).length > 0;
  // Last year's receipts that no member's ledger has, while they aren't in this year's opening figures.
  const notLinked =
    previousAccounts && previousMembers && notBroughtForward.some((d) => d.account === "notLinked" || d.account === "otherReceivables")
      ? notLinkedEntries(previousAccounts, previousMembers.statements, data.previousTransactions)
      : [];
  /** Kept in the app, but not closing with the audited figures this year starts with: left out of the statements. */
  const leftOut = !previousAccounts && hasBooks(previousBooks);
  /** The two years differ, and which figures are right only the treasurer knows. */
  const asking =
    canEdit &&
    !!previousAccounts &&
    lastYearClosed &&
    !!data.year &&
    !!data.previousYear &&
    openingsUnsure(data.year, data.previousYear) &&
    !closesWithOpenings(openingAgainstClosing(previousAccounts, accounts, chart));
  const lastClosingFund = previousAccounts ? closingGeneralFund(previousAccounts) : 0;

  const exportExcel = (kind: FileKind = "excel") => {
    const tables: ExcelTable[] = [
      ...[statements.rp, statements.ie, statements.bs].map((statement) => statementTable(statement, { ...society, name: societyName, auditor })),
      ...[notesTable(notes, [societyName, `Notes to the accounts · ${fy}`], signaturePlaces(societyName, auditor))].filter((t) => t !== null),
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
      ...lists.schedules,
      ...(lists.dues.rows.length ? [lists.dues] : []),
      ...(lists.contribution ? [lists.contribution] : []),
      ...(lists.duesKinds ? [lists.duesKinds] : []),
    ];
    saveTables(kind, tables, fileName("Final accounts", society.name || "society", data.year?.year || ""));
  };

  const auditorNote = canEdit && (
    <p className="no-print mt-1 text-sm text-slate-600">
      {auditor ? "The auditor's name and number are printed where they sign. " : "The auditor's name and number can be printed where they sign. "}
      <button type="button" className="link" onClick={() => setNamingAuditor(true)}>
        {auditor ? "Change them" : "Add them"}
      </button>
    </p>
  );

  const sheet = (title: string, body: React.ReactNode) => (
    <article className="card print-sheet p-4 sm:p-6">
      <div className="mb-4">
        <DocumentHeader society={society} title={title} subtitle={`${fy} · as on ${asOf}`} />
      </div>
      {body}
    </article>
  );

  if (view === "all") {
    const front = options.parts.audit
      ? [agreementPaper({ data, chart, accounts, previous: previousAccounts, now }), auditIndexPaper({ data, chart, accounts, records: societyRecords(data.chart) })]
      : [];
    return (
      <div className="page">
        <div className="no-print">
          <PageHeader
            title={`Full report – ${fy}`}
            description="The three statements, the trial balance, the schedules, the members' dues, the ledger of every account, and the bank and cash books month by month. To keep it as a file, choose “Save as PDF” in the print window."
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
          <section className="card mb-6 p-4 sm:p-5" aria-label="What to print">
            <h2 className="text-base font-semibold text-slate-900">What to print</h2>
            <div className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
              {REPORT_PARTS.map((part) => (
                <label key={part.id} className="flex items-start gap-2 text-sm text-slate-800">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4"
                    checked={options.parts[part.id]}
                    onChange={(e) => choose({ ...options, parts: { ...options.parts, [part.id]: e.target.checked } })}
                  />
                  <span>
                    {part.label}
                    {part.id === "members" && (
                      <span className="block text-xs text-slate-500">
                        The members&apos; own ledger, one account after the other: many pages.
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </div>
            <label className="mt-4 flex items-start gap-2 border-t border-slate-200 pt-4 text-sm text-slate-800">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4"
                checked={options.newPages}
                onChange={(e) => choose({ ...options, newPages: e.target.checked })}
              />
              <span>
                <span className="font-medium text-slate-900">Start every ledger and every book on a new page</span>
                <span className="block text-xs text-slate-500">
                  Each account and each month&apos;s bank or cash book opens its own page, with the society&apos;s name
                  on top, the way a book of accounts is kept. Untick to save paper: they then follow each other on a
                  page, and none is cut off from its heading or its total. The statements, the trial balance, the
                  schedules and the members&apos; dues start a new page either way.
                </span>
              </span>
            </label>
            <PrintHint className="mt-4 border-t border-slate-200 pt-4" />
          </section>
        </div>
        <FullReport
          society={society}
          yearLabel={data.year?.year || ""}
          accounts={accounts}
          chart={chart}
          statements={statements}
          auditor={auditor}
          notes={notes}
          books={books}
          schedules={lists.schedules}
          dues={lists.dues}
          contribution={lists.contribution}
          duesKinds={lists.duesKinds}
          memberAccounts={lists.memberAccounts}
          front={front}
          options={options}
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
              <Link href={`${base}/last-year`} className="btn btn-secondary">
                <Icon name="edit" /> Last year&apos;s figures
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
          {accounts.checks
            // Said more exactly below, when last year's books are in the app.
            .filter((c) => !(notBroughtForward.length > 0 && !hasOpening && c.text.startsWith("No opening balances")))
            .map((c, i) => (
              <Alert
                key={i}
                tone={c.tone}
                action={
                  c.page && (
                    <Link href={`${base}/${c.page}`} className="btn btn-secondary btn-sm">
                      {CHECK_PAGES[c.page]}
                    </Link>
                  )
                }
              >
                {c.text}
              </Alert>
            ))}
          {asking && data.year && data.previousYear && (
            <OpeningsQuestion societyId={societyId} year={data.year} previousYear={data.previousYear} onSaved={data.reload}>
              {[...booksDiffer, ...notBroughtForward]
                .slice(0, 4)
                .map((d) => `${d.name}: ${formatMoney(d.opening)} on the first day, ${formatMoney(d.lastClosing)} at the end of last year`)
                .join("; ")}
              {booksDiffer.length + notBroughtForward.length > 4 ? `; and ${booksDiffer.length + notBroughtForward.length - 4} more` : ""}.
            </OpeningsQuestion>
          )}
          {notBroughtForward.length > 0 && !asking && (
            <Alert
              tone="warning"
              title={
                hasOpening
                  ? `The opening balances aren't what FY ${data.previousYear?.year} closed with`
                  : `FY ${data.previousYear?.year}'s closing balances aren't brought forward yet`
              }
              action={
                <Link href={`${base}/last-year`} className="btn btn-secondary btn-sm">
                  Last year&apos;s figures
                </Link>
              }
            >
              {hasOpening ? (
                <>
                  {notBroughtForward
                    .slice(0, 3)
                    .map((d) => `${d.name}: ${formatMoney(d.opening)} now, ${formatMoney(d.lastClosing)} at the end of last year`)
                    .join("; ")}
                  {notBroughtForward.length > 3 ? `; and ${notBroughtForward.length - 3} more` : ""}. In “Last year&apos;s
                  figures”, bring them forward again.
                </>
              ) : (
                <>
                  Last year closed with {notBroughtForward.length} balance{notBroughtForward.length === 1 ? "" : "s"}{" "}
                  (funds, deposits, assets …) that this year doesn&apos;t start with yet, so the balance sheet below is
                  incomplete. In “Last year&apos;s figures”, press “Bring forward”.
                </>
              )}
            </Alert>
          )}
          {leftOut && !lastYearTyped && !data.year?.lock && (
            <Alert
              tone="info"
              title={`FY ${data.previousYear?.year} isn't shown beside this year yet`}
              action={
                <Link href={`${base}/last-year`} className="btn btn-secondary btn-sm">
                  Last year&apos;s figures
                </Link>
              }
            >
              It is in the app, but it closes with other figures than the ones typed for this year&apos;s first day. When it is entered
              in full and the two agree, its income and expenditure are filled in here.
            </Alert>
          )}
          {notLinked.length > 0 && (
            <Alert
              tone="warning"
              title={`Money of FY ${data.previousYear?.year} isn't linked to a member`}
              action={
                <Link href={`/society/${societyId}/year/${data.previousYear?.id}/transactions`} className="btn btn-secondary btn-sm">
                  Open its entries
                </Link>
              }
            >
              In no member&apos;s account: {notLinkedText(notLinked)}.{" "}
              {data.previousYear?.lock
                ? "Bring forward again in “Last year's figures”: it then stands on a line of its own."
                : "Choose the member there, then bring forward again in “Last year's figures”. If nobody knows whose money it is, bring forward all the same: it then stands on a line of its own."}
            </Alert>
          )}
          {booksDiffer.length > 0 && !asking && (
            <Alert
              tone="warning"
              title={`This year doesn't start where FY ${data.previousYear?.year} ended`}
              action={
                <Link href={`${base}/last-year`} className="btn btn-secondary btn-sm">
                  Last year&apos;s figures
                </Link>
              }
            >
              {booksDiffer
                .slice(0, 4)
                .map((d) => `${d.name}: ${formatMoney(d.opening)} on the first day, ${formatMoney(d.lastClosing)} at the end of last year`)
                .join("; ")}
              {booksDiffer.length > 4 ? `; and ${booksDiffer.length - 4} more` : ""}.
              {Math.abs(accounts.openingGeneralFund - lastClosingFund) > 0.004 &&
                notBroughtForward.length === 0 &&
                ` So the Income & Expenditure balance “as per last balance sheet” is ${formatMoney(accounts.openingGeneralFund)} here, but last year closed with ${formatMoney(lastClosingFund)}.`}{" "}
              In “Last year&apos;s figures”, bring them forward or correct them.
            </Alert>
          )}
          {maybeBought.length > 0 && (
            <Alert
              tone="info"
              title="Was an asset bought this year?"
              action={
                <Link href={`${base}/assets`} className="btn btn-secondary btn-sm">
                  Assets &amp; depreciation
                </Link>
              }
            >
              {maybeBought.map((p) => `${formatMoney(p.amount)} under “${p.head}”`).join(", ")}{" "}
              {maybeBought.length === 1 ? "is" : "are"} in this year&apos;s expenses, and {maybeBought.length === 1 ? "that is" : "those are"}{" "}
              also the name{maybeBought.length === 1 ? "" : "s"} of {maybeBought.length === 1 ? "a fixed asset" : "fixed assets"}. If
              the money bought something new (not a repair), choose “Bought this year” there: the cost then goes to the
              balance sheet, and only its depreciation is an expense.
            </Alert>
          )}
          {notDepreciated.length > 0 && (
            <Alert
              tone="info"
              title="Depreciation isn't charged yet"
              action={
                <Link href={`${base}/assets`} className="btn btn-secondary btn-sm">
                  Assets &amp; depreciation
                </Link>
              }
            >
              {notDepreciated.map((a) => `${a.name} (${a.rate}%)`).join(", ")}: the year&apos;s depreciation is worked out
              and waiting to be charged.
            </Alert>
          )}
          {notProvided.length > 0 && (
            <Alert
              tone="info"
              title={`Are there provisions for ${data.year?.year}?`}
              action={
                <Link href={`${base}/adjustments?add=provisions`} className="btn btn-secondary btn-sm">
                  Add provisions
                </Link>
              }
            >
              {lastYear} had {notProvided.map((p) => `${provisionLabel(p.name)} ${formatMoney(p.lastYear)}`).join(", ")}. This
              year has nothing for {notProvided.length === 1 ? "it" : "them"} yet.
            </Alert>
          )}
          {asAudited && asAudited.length > 0 && (
            <Alert tone="info" title="Shown as it was audited">
              This year is shown as the auditor signed it, with {asAudited.map((l) => l.label).join(", ")} as income. Leave it
              as it is. In years that aren&apos;t locked they go to the Reserve Fund in the balance sheet; unlock this year only
              if the auditor asks for a change.
            </Alert>
          )}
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

      {view === "rp" && (
        <StatementSheet society={society} statement={statements.rp} auditor={auditor} onOpen={openLedger}>
          {auditorNote}
        </StatementSheet>
      )}

      {view === "ie" && (
        <StatementSheet society={society} statement={statements.ie} auditor={auditor} onOpen={openLedger}>
          {(lastYearTyped || !lastYearInApp) && (
            <p className="no-print mt-3 text-sm text-slate-600">
              {lastYearTyped
                ? `The figures of ${lastYear} were typed in from its printed account. `
                : leftOut
                  ? `The ${lastYear} column is empty${data.year?.lock ? ", as it was when this year was locked" : ": that year closes with other figures than this year starts with"}. `
                  : `The ${lastYear} column is empty because that year's entries aren't in the app. `}
              {canEdit && (
                <button type="button" className="link" onClick={() => setTypingLastYear(true)}>
                  {lastYearTyped ? "Change them" : `Enter the figures of ${lastYear}`}
                </button>
              )}
            </p>
          )}
          {canEdit && (
            <p className="no-print mt-1 text-sm text-slate-600">
              This year&apos;s provisions (audit fee, education fund, sinking fund, bad debts …) are entered in Adjustments.{" "}
              <Link href={`${base}/adjustments?add=provisions`} className="link">
                Add or change them
              </Link>
            </p>
          )}
          {auditorNote}
          <PrintHint className="mt-3" />
        </StatementSheet>
      )}

      {view === "bs" && (
        <StatementSheet society={society} statement={statements.bs} auditor={auditor} onOpen={openLedger}>
          <p className={`no-print mt-3 text-sm ${Math.abs(difference) < 0.01 ? "text-emerald-700" : "text-red-600"}`}>
            {Math.abs(difference) < 0.01
              ? "Both sides agree."
              : `The two sides differ by ${formatMoney(difference)}. Check the adjustments.`}
          </p>
          {lastYearGap > 0.004 && (
            <p className="no-print mt-1 text-sm text-red-600">
              Last year&apos;s two totals differ by {formatMoney(lastYearGap)}. Compare the amounts with last year&apos;s printed balance sheet.
            </p>
          )}
          <p className="no-print mt-1 text-sm text-slate-600">
            The {statements.bs.previous} column is last year&apos;s balance sheet, entered in{" "}
            <Link href={`${base}/last-year`} className="link">
              Last year&apos;s figures
            </Link>
            . Assets and their depreciation are in{" "}
            <Link href={`${base}/assets`} className="link">
              Assets &amp; depreciation
            </Link>
            .
          </p>
          {canEdit && (registerIsMore || notListed > 0.99) && (
            <p className="no-print mt-1 text-sm text-slate-600">
              {registerIsMore
                ? `The fixed deposits aren't printed by receipt: the F.D. register comes to more than the ${formatMoney(inDeposits)} here. Compare the two in `
                : restIsInterest
                  ? `${formatMoney(notListed)} of the fixed deposits is interest added to the ones listed. Nothing to do. You see them in `
                  : `${formatMoney(notListed)} of the fixed deposits isn't listed by receipt. To print receipt numbers and dates, add each receipt in `}
              <Link href={`${base}/funds`} className="link">
                Funds &amp; fixed deposits
              </Link>
              .
            </p>
          )}
          {canEdit && ended.length > 0 && (
            <p className="no-print mt-1 text-sm text-slate-600">
              {ended.map((i) => `${i.fd.number ? `Receipt no. ${i.fd.number}` : i.fd.bank} ended on ${formatDate(i.fd.maturityDate)}`).join(", ")}. If the bank
              renewed {ended.length > 1 ? "them" : "it"}, press “Renew” in{" "}
              <Link href={`${base}/funds`} className="link">
                Funds &amp; fixed deposits
              </Link>{" "}
              and enter the new receipt number and dates; if the money came back, press “Closed” there.
            </p>
          )}
          {auditorNote}
          {canEdit && (
            <p className="no-print mt-1 text-sm text-slate-600">
              {notes.length ? "The notes to the accounts are printed after it. " : "Notes to the accounts (how they are kept, claims against the society) can be printed after it. "}
              <button type="button" className="link" onClick={() => setWritingNotes(true)}>
                {notes.length ? "Change them" : "Add them"}
              </button>
            </p>
          )}
          <PrintHint className="mt-3" />
        </StatementSheet>
      )}
      {view === "bs" && notes.length > 0 && (
        <div className="mt-6 print:mt-0">
          <NotesSheet society={society} notes={notes} title={`Notes to the accounts · ${fy}`} auditor={auditor} />
        </div>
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
              {isMoneyAccount(account) && (
                <p className="mt-1 text-xs text-slate-500">
                  This is the society&apos;s own {account === "cash" ? "cash" : "money in the bank"}: what comes in is a debit (Dr),
                  what goes out is a credit (Cr). A bank&apos;s passbook uses the two words the other way round, because it is
                  written from the bank&apos;s side.
                </p>
              )}
              {account === "members" && (
                <p className="mt-1 text-xs text-slate-500">
                  Money received from members is credited (Cr) as it comes in. What they were charged is entered once, on the
                  last day: that entry makes it the year&apos;s income. The closing balance is what they still owe (Dr) or have
                  paid in advance (Cr).
                </p>
              )}
            </>,
          )}
        </>
      )}

      {namingAuditor && (
        <AuditorDialog
          societyId={societyId}
          yearId={yearId}
          yearLabel={fy}
          auditor={auditor}
          lastYear={auditorDetails(data.previousYear?.auditor)}
          onClose={() => setNamingAuditor(false)}
          onSaved={() => {
            setNamingAuditor(false);
            data.reload();
          }}
        />
      )}
      {writingNotes && (
        <AccountNotesDialog
          societyId={societyId}
          yearId={yearId}
          yearLabel={fy}
          notes={notes}
          ready={readyNotes(accounts, chart, rates)}
          lastYear={noteLines(data.previousYear?.accountNotes)}
          onClose={() => setWritingNotes(false)}
          onSaved={() => {
            setWritingNotes(false);
            data.reload();
          }}
        />
      )}
      {typingLastYear && (
        <LastYearDialog
          societyId={societyId}
          yearId={yearId}
          label={lastYear}
          heads={lastYearHeads(input)}
          figures={data.year?.lastYearFigures}
          booksLabel={lastYearInApp ? `FY ${data.previousYear?.year}` : undefined}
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
