"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon, type IconName } from "@/components/Icon";
import { DocumentHeader } from "@/components/DocumentHeader";
import { Alert, Badge, EmptyState, PageHeader, PageLoader } from "@/components/ui";
import { formatAmount, formatMoney, monthName } from "@/lib/format";
import { formatDate } from "@/lib/dateFormat";
import { bankAccountsOf, bankBalances, bankIdOf, bankOpenings, bankTotal, openingsFromLastYear } from "@/lib/banks";
import { cashBalances } from "@/lib/cash";
import {
  type MemberStatement,
  hasAnyDemand,
  isStatementRelevant,
  orderMembersByFlat,
} from "@/lib/memberDues";
import {
  type ComplianceCheck,
  ageDues,
  buildChecks,
  buildDemandRegister,
  buildDuesControl,
  buildReceiptsPayments,
  checkReceiptNumbers,
  lowestCashBalance,
  yearAsOf,
} from "@/lib/reports";
import { type ExcelTable, fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { chartFor } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

type Tab = "checks" | "rp" | "dues" | "register" | "receipts";

const TABS: Array<{ key: Tab; label: string; icon: IconName }> = [
  { key: "checks", label: "Checks", icon: "check" },
  { key: "rp", label: "Receipts & payments", icon: "book" },
  { key: "dues", label: "Member dues", icon: "wallet" },
  { key: "register", label: "Demand register", icon: "calendar" },
  { key: "receipts", label: "Receipt numbers", icon: "receipt" },
];

const initialTab = (): Tab => {
  if (typeof window === "undefined") return "checks";
  const t = new URLSearchParams(window.location.search).get("tab");
  return TABS.some((x) => x.key === t) ? (t as Tab) : "checks";
};

export default function ReportsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  // The page shows a loader first, so reading the URL here is safe.
  const [tab, setTab] = useState<Tab>(initialTab);
  const [exporting, setExporting] = useState(false);

  const yearLabel = data.year?.year;
  const fy = yearLabel ? `FY ${yearLabel}` : "";
  const asOf = yearAsOf(yearLabel);

  const report = useMemo(() => {
    const year = data.year;
    const openings = bankOpenings(year);
    const opening = { bank: bankTotal(openings), cash: Number(year?.cashOpeningBalance) || 0 };
    const closings = bankBalances(data.transactions, openings);
    const banks = bankAccountsOf(chartFor(data), data.transactions, openings);
    const severalBanks = banks.length > 1;
    /** With several accounts: each one this year used, for the receipts and payments account. */
    const rpBanks: RPBank[] = severalBanks
      ? banks
          .filter((b) => openings[b.id] || data.transactions.some((t) => bankIdOf(t) === b.id))
          .map((b) => ({ name: b.name, opening: openings[b.id] || 0, closing: closings[b.id] || 0 }))
      : [];
    const relevant: MemberStatement[] = orderMembersByFlat(data.members)
      .map((m) => data.statements.get(m.id))
      .filter((s): s is MemberStatement => !!s && isStatementRelevant(s, yearLabel));
    const rp = buildReceiptsPayments(data.transactions, opening);
    const dues = buildDuesControl({
      statements: relevant,
      members: data.members,
      transactions: data.transactions,
      demands: data.demands,
      asOf,
    });
    const register = buildDemandRegister(relevant, yearLabel);
    const receiptCheck = checkReceiptNumbers(data.yearEntries);
    const ageing = relevant.map((s) => ageDues(s, yearLabel, asOf)).filter((a): a is NonNullable<typeof a> => !!a);
    const lowestCash = lowestCashBalance(data.transactions, opening.cash);
    let openingMismatch: Parameters<typeof buildChecks>[0]["openingMismatch"] = null;
    if (data.previousYear) {
      const last = openingsFromLastYear(
        openings,
        bankBalances(data.previousTransactions, bankOpenings(data.previousYear)),
      );
      const differences = banks
        .filter((b) => b.id in last)
        .map((b) => ({ name: b.name, amount: Math.round(((openings[b.id] || 0) - last[b.id]) * 100) / 100 }))
        .filter((d) => Math.abs(d.amount) > 0.004);
      const prevCash = cashBalances(data.previousTransactions, { cash: data.previousYear.cashOpeningBalance }).cash;
      const cash = Math.round((opening.cash - prevCash) * 100) / 100;
      if (differences.length || Math.abs(cash) > 0.004) {
        openingMismatch = {
          bank: differences.reduce((sum, d) => sum + d.amount, 0),
          cash,
          ...(severalBanks ? { banks: differences } : {}),
        };
      }
    }
    const checks = buildChecks({
      society: data.society,
      interest: data.interest,
      statements: relevant,
      ageing,
      duesControl: dues,
      receiptCheck,
      lowestCash,
      openingMismatch,
      formatMoney,
      formatDate,
    });
    return { rp, rpBanks, severalBanks, dues, register, receiptCheck, checks };
  }, [data, yearLabel, asOf]);

  const pickTab = (next: Tab) => {
    setTab(next);
    window.history.replaceState(null, "", `${window.location.pathname}?tab=${next}`);
  };

  const exportExcel = async (kind: FileKind = "excel") => {
    setExporting(true);
    try {
      const title = (name: string) => [data.society.name || "Society", `${name} – ${fy}`];
      const { rp, rpBanks, dues, register, receiptCheck } = report;
      const tables: ExcelTable[] = [
        {
          sheet: "Receipts & Payments",
          title: title("Receipts and Payments Account"),
          columns: [
            { header: "Receipts", width: 36 },
            { header: "Amount", money: true },
            { header: "Payments", width: 36 },
            { header: "Amount", money: true },
          ],
          rows: rpRows(rp, rpBanks).map(([r, ra, p, pa]) => [r, ra, p, pa]),
        },
        {
          sheet: "Member dues",
          title: title(`Member dues control account (as on ${formatDate(asOf)})`),
          columns: [{ header: "Particulars", width: 48 }, { header: "Amount", money: true }],
          rows: duesRows(dues).map(([label, amount]) => [label, amount]),
          notes: dues.unallocated.length
            ? [`${dues.unallocated.length} receipt(s) are not linked to any member – see the next sheet.`]
            : undefined,
        },
        ...(dues.unallocated.length
          ? [
              {
                sheet: "Receipts not linked",
                title: title("Member receipts not linked to a member"),
                columns: [
                  { header: "Date", width: 12 },
                  { header: "Receipt no.", width: 12 },
                  { header: "Name", width: 28 },
                  { header: "Head", width: 26 },
                  { header: "Amount", money: true },
                ],
                rows: dues.unallocated.map((t) => [formatDate(t.date), t.receiptNumber || "", t.memberName || "", t.incomeType || "", Number(t.amount) || 0]),
              } as ExcelTable,
            ]
          : []),
        {
          sheet: "Demand register",
          title: title("Demand register"),
          columns: [
            { header: "Month", width: 16 },
            ...register.heads.map((h) => ({ header: h.name, money: true })),
            { header: "Interest", money: true },
            { header: "Total demand", money: true },
            { header: "Received", money: true },
            { header: "Dues at month end (- = advance)", money: true },
          ],
          rows: register.rows.map((r) => [
            monthName(r.month),
            ...register.heads.map((h) => r.byHead[h.id] || 0),
            r.interest,
            r.total,
            r.received,
            r.upcoming ? null : r.closing,
          ]),
          footer: [
            [
              "Total",
              ...register.heads.map((h) => register.rows.reduce((s, r) => s + (r.byHead[h.id] || 0), 0)),
              register.rows.reduce((s, r) => s + r.interest, 0),
              register.rows.reduce((s, r) => s + r.total, 0),
              register.rows.reduce((s, r) => s + r.received, 0),
              null,
            ],
          ],
        },
        {
          sheet: "Receipt numbers",
          title: title("Receipt number check"),
          columns: [{ header: "Check", width: 30 }, { header: "Details", width: 70 }],
          rows: [
            ["Series", receiptCheck.series ? `${receiptCheck.series.prefix}${receiptCheck.series.from} to ${receiptCheck.series.prefix}${receiptCheck.series.to}` : "No numbered series"],
            ["Missing numbers", receiptCheck.gapCount ? `${receiptCheck.gapCount}: ${receiptCheck.gaps.join(", ")}${receiptCheck.gapCount > receiptCheck.gaps.length ? " …" : ""}` : "None"],
            ...receiptCheck.duplicates.map((d) => [
              `Used twice: ${d.number}`,
              d.entries.map((t) => `${formatDate(t.date)} ${t.memberName || ""} ${formatMoney(Number(t.amount) || 0)}`).join("; "),
            ] as [string, string]),
            ["Receipts without a number", String(receiptCheck.withoutNumber.length)],
          ],
        },
      ];
      await saveTables(kind, tables, fileName(data.society.name, "Reports", fy));
    } finally {
      setExporting(false);
    }
  };

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error}</Alert>
      </div>
    );
  }

  const linkFor = (path: string) => (path === "society" ? `/society/${societyId}` : `${base}${path}`);

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="Statements and checks"
          description={`Statements for the committee and the auditor, and checks that catch common mistakes – ${fy}.`}
          actions={
            <>
              <button type="button" className="btn btn-secondary" onClick={() => window.print()}>
                <Icon name="printer" /> Print
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => exportExcel("word")} disabled={exporting} title="Download as a Word file">
                <Icon name="file" /> {exporting ? "Preparing…" : "Word"}
              </button>
              <AutoDownload run={() => exportExcel("word")} />
              <button type="button" className="btn btn-secondary" onClick={() => exportExcel("excel")} disabled={exporting}>
                <Icon name="download" /> {exporting ? "Preparing…" : "Excel (all)"}
              </button>
            </>
          }
        />
        <nav aria-label="Reports" className="no-scrollbar -mx-1 mb-5 flex gap-1 overflow-x-auto px-1">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => pickTab(t.key)}
              aria-pressed={tab === t.key}
              className={`btn btn-sm shrink-0 ${tab === t.key ? "btn-primary" : "btn-secondary"}`}
            >
              <Icon name={t.icon} />
              {t.label}
              {t.key === "checks" && report.checks.some((c) => c.tone === "warning") && (
                <span className="ml-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-amber-500 px-1 text-xs font-bold text-white">
                  {report.checks.filter((c) => c.tone === "warning").length}
                </span>
              )}
            </button>
          ))}
        </nav>
      </div>

      {tab === "checks" && <ChecksView checks={report.checks} linkFor={linkFor} onTab={pickTab} />}

      {tab === "rp" && (
        <ReportSheet
          data={data}
          title="Receipts and payments account"
          subtitle={`For the year ${fy.replace("FY ", "")} (1 April – 31 March)`}
          note={`Money actually received and paid in the year, by head. Contra entries (cash deposited in or withdrawn from the bank${
            report.severalBanks ? ", or moved between bank accounts" : ""
          }) are left out as they are neither.`}
        >
          <RPTable rows={rpRows(report.rp, report.rpBanks)} />
          {Math.abs(report.rp.contraNet) > 0.004 && (
            <div className="mt-3 no-print">
              <Alert tone="warning" title="Contra entries don't pair up">
                {report.severalBanks
                  ? "Money moved between cash and bank, or between two bank accounts,"
                  : "Money moved into the bank and out of cash (or the other way)"}{" "}
                should be recorded as two equal entries. They differ by{" "}
                {formatMoney(Math.abs(report.rp.contraNet))}.
              </Alert>
            </div>
          )}
        </ReportSheet>
      )}

      {tab === "dues" && (
        <ReportSheet
          data={data}
          title="Member dues control account"
          subtitle={`As on ${formatDate(asOf)}`}
          note="Ties all member ledgers together and to the cash book. Bills dated after today are not included."
        >
          {!hasAnyDemand(data.demands) ? (
            <EmptyState icon="receipt" title="No demands set" description="Set up demands to see member dues." />
          ) : (
            <DuesView dues={report.dues} />
          )}
        </ReportSheet>
      )}

      {tab === "register" && (
        <ReportSheet
          data={data}
          title="Demand register"
          subtitle={fy}
          note="What was charged to members each month, by head, and what they paid in that month."
        >
          <RegisterTable register={report.register} writtenOff={report.dues.writtenOff} />
        </ReportSheet>
      )}

      {tab === "receipts" && (
        <ReportSheet
          data={data}
          title="Receipt number check"
          subtitle={fy}
          note="Every receipt issued should have its own number, in one unbroken series. Explain missing numbers (e.g. cancelled receipts) to the auditor."
        >
          <ReceiptsView check={report.receiptCheck} base={base} />
        </ReportSheet>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function ReportSheet({
  data,
  title,
  subtitle,
  note,
  children,
}: {
  data: ReturnType<typeof useYearData>;
  title: string;
  subtitle?: string;
  note?: string;
  children: ReactNode;
}) {
  return (
    <section className="card print-sheet p-4 sm:p-6">
      <div className="print-only mb-4">
        <DocumentHeader society={data.society} title={title} subtitle={subtitle} />
      </div>
      <div className="no-print mb-4">
        <h2 className="text-lg font-semibold text-slate-900">{title}</h2>
        {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
      </div>
      {children}
      {note && <p className="mt-4 text-xs text-slate-500">{note}</p>}
    </section>
  );
}

function ChecksView({
  checks,
  linkFor,
  onTab,
}: {
  checks: ComplianceCheck[];
  linkFor: (path: string) => string;
  onTab: (tab: Tab) => void;
}) {
  const order = { warning: 0, info: 1, ok: 2 } as const;
  const sorted = [...checks].sort((a, b) => order[a.tone] - order[b.tone]);
  return (
    <div className="space-y-3">
      {sorted.map((c) => (
        <div key={c.id} className="card flex items-start gap-3 p-4">
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
              c.tone === "warning"
                ? "bg-amber-50 text-amber-600"
                : c.tone === "ok"
                  ? "bg-emerald-50 text-emerald-600"
                  : "bg-blue-50 text-blue-600"
            }`}
          >
            <Icon name={c.tone === "warning" ? "alert" : c.tone === "ok" ? "check" : "info"} className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-slate-900">{c.title}</p>
            <p className="mt-0.5 text-sm text-slate-600">{c.detail}</p>
          </div>
          {c.link &&
            (c.link.path.startsWith("/statements?tab=") ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm no-print shrink-0 self-center"
                onClick={() => onTab(c.link!.path.split("=")[1] as Tab)}
              >
                {c.link.label}
              </button>
            ) : (
              <Link href={linkFor(c.link.path)} className="btn btn-secondary btn-sm no-print shrink-0 self-center">
                {c.link.label}
              </Link>
            ))}
        </div>
      ))}
      <p className="pt-1 text-xs text-slate-500">
        These checks help you prepare for the audit; they are not legal advice. Rules differ by state and
        by your society&apos;s bye-laws – confirm with your auditor.
      </p>
    </div>
  );
}

type RPRow = [string, number | null, string, number | null, boolean?];

interface RPBank {
  name: string;
  opening: number;
  closing: number;
}

function rpRows(rp: ReturnType<typeof buildReceiptsPayments>, banks: RPBank[]): RPRow[] {
  // One line for the bank, or one for each account when there are several.
  const atBank = (key: "opening" | "closing"): Array<[string, number]> =>
    banks.length
      ? banks.map((b) => [`   Cash at bank – ${b.name}`, b[key]])
      : [["   Cash at bank", rp[key].bank]];
  const left: Array<[string, number | null, boolean?]> = [
    ["Opening balance", null, true],
    ["   Cash in hand", rp.opening.cash],
    ...atBank("opening"),
    ...rp.receipts.map((r) => [r.head, r.amount] as [string, number]),
  ];
  if (rp.contraNet > 0.004) left.push(["Contra entries not matched", rp.contraNet]);
  const right: Array<[string, number | null, boolean?]> = [
    ...rp.payments.map((p) => [p.head, p.amount] as [string, number]),
  ];
  if (rp.contraNet < -0.004) right.push(["Contra entries not matched", -rp.contraNet]);
  right.push(["Closing balance", null, true], ["   Cash in hand", rp.closing.cash], ...atBank("closing"));
  const rows: RPRow[] = [];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    rows.push([left[i]?.[0] ?? "", left[i]?.[1] ?? null, right[i]?.[0] ?? "", right[i]?.[1] ?? null]);
  }
  const totalLeft = rp.opening.cash + rp.opening.bank + rp.totalReceipts + Math.max(rp.contraNet, 0);
  const totalRight = rp.totalPayments + Math.max(-rp.contraNet, 0) + rp.closing.cash + rp.closing.bank;
  rows.push(["Total", Math.round(totalLeft * 100) / 100, "Total", Math.round(totalRight * 100) / 100, true]);
  return rows;
}

function RPTable({ rows }: { rows: RPRow[] }) {
  const body = rows.slice(0, -1);
  const total = rows[rows.length - 1];
  const cell = (label: string, amount: number | null) => (
    <>
      <td className={label.startsWith("   ") ? "pl-8 text-slate-600" : amount === null && label ? "font-semibold" : ""}>
        {label.trim()}
      </td>
      <td className="num">{amount === null ? "" : formatAmount(amount)}</td>
    </>
  );
  return (
    <div className="overflow-x-auto">
      <table className="table min-w-[40rem] border border-slate-200">
        <thead>
          <tr>
            <th>Receipts</th>
            <th className="num">Amount (₹)</th>
            <th className="border-l border-slate-200">Payments</th>
            <th className="num">Amount (₹)</th>
          </tr>
        </thead>
        <tbody>
          {body.map((r, i) => (
            <tr key={i}>
              {cell(r[0], r[1])}
              <td className={`border-l border-slate-200 ${r[2].startsWith("   ") ? "pl-8 text-slate-600" : r[3] === null && r[2] ? "font-semibold" : ""}`}>
                {r[2].trim()}
              </td>
              <td className="num">{r[3] === null ? "" : formatAmount(r[3])}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Total</td>
            <td className="num">{formatAmount(total[1] || 0)}</td>
            <td className="border-l border-slate-200">Total</td>
            <td className="num">{formatAmount(total[3] || 0)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** -x without a "-0.00". */
const neg = (n: number) => (n ? -n : 0);

function duesRows(d: ReturnType<typeof buildDuesControl>): Array<[string, number | null]> {
  const rows: Array<[string, number | null]> = [
    ["Opening balance – arrears", d.openingArrears],
    ["Less: opening advances", neg(d.openingAdvance)],
    ["Add: demands raised", null],
    ...d.demandByHead.map((h) => [`   ${h.name}`, h.amount] as [string, number]),
  ];
  if (d.interest > 0) rows.push(["Add: interest on late payment", d.interest]);
  if (d.reversals > 0) rows.push(["Add: receipts reversed / advances refunded", d.reversals]);
  rows.push(["Less: received from members", neg(d.receipts)]);
  if (d.writtenOff > 0) rows.push(["Less: dues written off", neg(d.writtenOff)]);
  if (Math.abs(d.transfersNet) > 0.004) rows.push(["Flat transfers (net)", d.transfersNet]);
  rows.push(
    ["Closing balance (net)", d.closingNet],
    ["   Arrears to collect", d.closingArrears],
    ["   Less: advances held", neg(d.closingAdvance)],
    ["Cash book check", null],
    ["   Member receipts in the cash book", d.cashbookReceipts],
    ["   Less: receipts not linked to a member", neg(d.unallocated.reduce((s, t) => s + (Number(t.amount) || 0), 0))],
    ["   Receipts in member ledgers", d.receipts],
    ["   Difference", d.difference],
  );
  return rows;
}

function DuesView({ dues }: { dues: ReturnType<typeof buildDuesControl> }) {
  const rows = duesRows(dues);
  const strong = new Set(["Closing balance (net)", "Opening balance – arrears"]);
  return (
    <div className="space-y-4">
      <table className="table border border-slate-200">
        <tbody>
          {rows.map(([label, amount], i) => (
            <tr key={i} className={strong.has(label) ? "bg-slate-50" : ""}>
              <td
                className={
                  label.startsWith("   ")
                    ? "pl-8 text-slate-600"
                    : amount === null || strong.has(label)
                      ? "font-semibold text-slate-900"
                      : ""
                }
              >
                {label.trim()}
              </td>
              <td className={`num ${strong.has(label) ? "font-semibold" : ""} ${label.includes("Difference") && Math.abs(amount || 0) > 0.004 ? "text-red-600" : ""}`}>
                {amount === null ? "" : formatAmount(amount)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {Math.abs(dues.difference) > 0.004 && (
        <Alert tone="warning" title="Ledgers and cash book differ">
          Usually a receipt is linked to a member who has left, or two members share a name.
        </Alert>
      )}
      {dues.unallocated.length > 0 && (
        <div>
          <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
            Receipts not linked to any member <Badge tone="amber">{dues.unallocated.length}</Badge>
          </h3>
          <div className="overflow-x-auto">
            <table className="table border border-slate-200">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Receipt no.</th>
                  <th>Name</th>
                  <th>Head</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {dues.unallocated.map((t) => (
                  <tr key={t.id}>
                    <td className="whitespace-nowrap">{formatDate(t.date)}</td>
                    <td>{t.receiptNumber || "—"}</td>
                    <td>{t.memberName || "—"}</td>
                    <td>{t.incomeType || "—"}</td>
                    <td className="num">{formatMoney(Number(t.amount) || 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Edit these entries in Transactions and pick the member, so they count in that member&apos;s dues.
          </p>
        </div>
      )}
    </div>
  );
}

function RegisterTable({ register, writtenOff }: { register: ReturnType<typeof buildDemandRegister>; writtenOff: number }) {
  const { heads, rows } = register;
  const total = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + pick(r), 0);
  const showInterest = rows.some((r) => r.interest > 0);
  if (heads.length === 0) {
    return <EmptyState icon="receipt" title="No demands yet" description="Set up demands to see the register." />;
  }
  return (
    <div className="overflow-x-auto">
      <table className="table min-w-[44rem] border border-slate-200">
        <thead>
          <tr>
            <th>Month</th>
            {heads.map((h) => (
              <th key={h.id} className="num">
                {h.name}
              </th>
            ))}
            {showInterest && <th className="num">Interest</th>}
            <th className="num">Total demand</th>
            <th className="num">Received</th>
            <th className="num">Dues at month end</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.month} className={r.upcoming ? "text-slate-400" : ""}>
              <td className="whitespace-nowrap">
                {monthName(r.month)}
                {r.upcoming && <span className="ml-1 text-xs">(upcoming)</span>}
              </td>
              {heads.map((h) => (
                <td key={h.id} className="num">
                  {r.byHead[h.id] ? formatAmount(r.byHead[h.id]) : "—"}
                </td>
              ))}
              {showInterest && <td className="num">{r.interest ? formatAmount(r.interest) : "—"}</td>}
              <td className="num font-semibold">{formatAmount(r.total)}</td>
              <td className="num">{formatAmount(r.received)}</td>
              <td className={`num ${r.closing < 0 ? "text-emerald-700" : ""}`}>
                {r.upcoming ? "—" : `${formatAmount(Math.abs(r.closing))}${r.closing < 0 ? " adv." : ""}`}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td>Total</td>
            {heads.map((h) => (
              <td key={h.id} className="num">
                {formatAmount(total((r) => r.byHead[h.id] || 0))}
              </td>
            ))}
            {showInterest && <td className="num">{formatAmount(total((r) => r.interest))}</td>}
            <td className="num">{formatAmount(total((r) => r.total))}</td>
            <td className="num">{formatAmount(total((r) => r.received))}</td>
            <td />
          </tr>
        </tfoot>
      </table>
      <p className="mt-2 text-xs text-slate-500">
        Dues at month end = opening balance {formatAmount(register.opening)} + everything charged so far − everything
        received so far{writtenOff > 0 && ` − dues written off (${formatAmount(writtenOff)} in the year)`}, for all members together (&ldquo;adv.&rdquo; = members have paid ahead).
      </p>
    </div>
  );
}

function ReceiptsView({ check, base }: { check: ReturnType<typeof checkReceiptNumbers>; base: string }) {
  return (
    <div className="space-y-5 text-sm">
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 p-3">
          <dt className="text-slate-500">Series</dt>
          <dd className="mt-0.5 font-semibold text-slate-900">
            {check.series
              ? `${check.series.prefix}${check.series.from} – ${check.series.prefix}${check.series.to}`
              : "No numbered receipts"}
          </dd>
        </div>
        <div className="rounded-lg border border-slate-200 p-3">
          <dt className="text-slate-500">Missing in the series</dt>
          <dd className={`mt-0.5 font-semibold ${check.gapCount ? "text-amber-700" : "text-emerald-700"}`}>
            {check.gapCount || "None"}
          </dd>
        </div>
        <div className="rounded-lg border border-slate-200 p-3">
          <dt className="text-slate-500">Used twice</dt>
          <dd className={`mt-0.5 font-semibold ${check.duplicates.length ? "text-amber-700" : "text-emerald-700"}`}>
            {check.duplicates.length || "None"}
          </dd>
        </div>
      </dl>

      {check.gapCount > 0 && (
        <div>
          <h3 className="mb-2 font-semibold text-slate-900">Missing numbers</h3>
          <div className="flex flex-wrap gap-1.5">
            {check.gaps.map((g) => (
              <span key={g} className="badge badge-amber tabular">
                {g}
              </span>
            ))}
            {check.gapCount > check.gaps.length && (
              <span className="text-slate-500">and {check.gapCount - check.gaps.length} more</span>
            )}
          </div>
        </div>
      )}

      {check.duplicates.length > 0 && (
        <div>
          <h3 className="mb-2 font-semibold text-slate-900">Numbers used more than once</h3>
          <div className="overflow-x-auto">
            <table className="table border border-slate-200">
              <thead>
                <tr>
                  <th>Receipt no.</th>
                  <th>Date</th>
                  <th>Received from</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {check.duplicates.flatMap((d) =>
                  d.entries.map((t, i) => (
                    <tr key={t.id}>
                      <td className="font-semibold">{i === 0 ? d.number : ""}</td>
                      <td className="whitespace-nowrap">{formatDate(t.date)}</td>
                      <td>{t.memberName || t.incomeType || "—"}</td>
                      <td className="num">{formatMoney(Number(t.amount) || 0)}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {check.cancelled.length > 0 && (
        <div>
          <h3 className="mb-2 font-semibold text-slate-900">Cancelled receipts</h3>
          <div className="overflow-x-auto">
            <table className="table border border-slate-200">
              <thead>
                <tr>
                  <th>Receipt no.</th>
                  <th>Date</th>
                  <th>Received from</th>
                  <th className="num">Amount</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {check.cancelled.map((t) => (
                  <tr key={t.id}>
                    <td className="font-semibold">{t.receiptNumber || "—"}</td>
                    <td className="whitespace-nowrap">{formatDate(t.date)}</td>
                    <td>{t.memberName || t.incomeType || "—"}</td>
                    <td className="num text-slate-400 line-through">{formatMoney(Number(t.amount) || 0)}</td>
                    <td>{t.cancelled?.reason || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Keep the cancelled receipt (all copies) in the receipt book for the auditor.
          </p>
        </div>
      )}

      {check.withoutNumber.length > 0 && (
        <p className="text-slate-600">
          {check.withoutNumber.length} income entr{check.withoutNumber.length === 1 ? "y has" : "ies have"} no
          receipt number (e.g. bank interest credited by the bank – that is fine).
        </p>
      )}

      <p className="no-print text-xs text-slate-500">
        Fix numbers in{" "}
        <Link href={`${base}/transactions`} className="link">
          Transactions
        </Link>
        . New entries suggest the next free number and warn about numbers already used.
      </p>
    </div>
  );
}
