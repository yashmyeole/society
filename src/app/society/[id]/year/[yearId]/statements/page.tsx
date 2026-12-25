"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { Icon, type IconName } from "@/components/Icon";
import { DocumentHeader } from "@/components/DocumentHeader";
import { Alert, Badge, EmptyState, Field, PageHeader, PageLoader } from "@/components/ui";
import { formatAmount, formatMoney, monthName } from "@/lib/format";
import { formatDate } from "@/lib/dateFormat";
import type { ChartConfig } from "@/lib/accounts";
import { ratesOf } from "@/lib/assets";
import { type DuesTransaction, getFinancialYearRange, hasAnyDemand } from "@/lib/memberDues";
import { PAYMENT_METHOD_LABELS } from "@/lib/receiptMessage";
import {
  type ComplianceCheck,
  type buildDemandRegister,
  type buildDuesControl,
  type NumberedLine,
  type ReceiptCheck,
  type buildReceiptsPayments,
  numberedList,
  receiptsWithoutNumber,
  numbersBeside,
  seriesText,
  yearAsOf,
  yearMonths,
} from "@/lib/reports";
import { type ExcelCell, type ExcelTable, fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { chartFor, useAccounts } from "@/lib/useAccounts";
import { type YearTransaction, useYearData } from "@/lib/useYearData";
import { receiptsPaymentsOf, reportsOfYear } from "@/lib/yearChecks";

type Tab = "checks" | "rp" | "dues" | "register" | "given" | "vouchers" | "receipts";

const TABS: Array<{ key: Tab; label: string; icon: IconName }> = [
  { key: "checks", label: "Checks", icon: "check" },
  { key: "rp", label: "Receipts & payments", icon: "book" },
  { key: "dues", label: "Member dues", icon: "wallet" },
  { key: "register", label: "Demand register", icon: "calendar" },
  { key: "given", label: "Receipts given", icon: "receipt" },
  { key: "vouchers", label: "Payment vouchers", icon: "file" },
  { key: "receipts", label: "Receipt numbers", icon: "receipt" },
];

/** Tabs that can show one month. */
const WITH_MONTH: Tab[] = ["rp", "given", "vouchers"];

export default function ReportsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId, { bank: "earlier" });
  // Not window.location: when a link of another page opens this one, that still has the other page's address.
  const asked = useSearchParams().get("tab");
  const tab = TABS.find((t) => t.key === asked)?.key ?? "checks";
  const [exporting, setExporting] = useState(false);
  /** First day of the month chosen for the money statement and the two lists; null: the whole year. */
  const [month, setMonth] = useState<number | null>(null);

  const yearLabel = data.year?.year;
  const fy = yearLabel ? `FY ${yearLabel}` : "";
  const [now] = useState(() => Date.now());
  const asOf = yearAsOf(yearLabel, now);

  const accounts = useAccounts(data);
  const report = useMemo(() => {
    const chart = chartFor(data);
    return reportsOfYear(data, chart, accounts, ratesOf(chart, data.year, data.previousYear), now);
  }, [data, accounts, now]);

  const months = yearMonths(yearLabel).filter((m) => m <= now);
  const period = useMemo(() => {
    if (month === null) return undefined;
    const d = new Date(month);
    return { from: month, to: new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime() };
  }, [month]);
  const shown = useMemo(() => {
    const inPeriod = (t: YearTransaction) => !period || (t.date >= period.from && t.date < period.to);
    return {
      money: period ? receiptsPaymentsOf(data, chartFor(data), now, period) : report,
      given: numberedList(data.yearEntries.filter(inPeriod), "income", chartFor(data)),
      vouchers: numberedList(data.yearEntries.filter(inPeriod), "expense"),
    };
  }, [data, period, report, now]);
  const range = getFinancialYearRange(yearLabel);
  const yearOver = !range || now >= range.end;
  const listPeriod = month === null ? fy : monthName(month);
  const moneyPeriod =
    month !== null
      ? `For ${monthName(month)}${!yearOver && period && period.to > now ? ` (up to ${formatDate(now)})` : ""}`
      : yearOver
        ? `For the year ${yearLabel || ""} (1 April – 31 March)`
        : `${formatDate(range.start)} to ${formatDate(asOf)} (the year is not over)`;
  const payeeOf = (t: YearTransaction) => t.payee || data.vendors.find((v) => v.id === t.vendorId)?.name || "";
  /** The tab makes a file of its own: a list, or the money statement of one month. */
  const ownFile = tab === "given" || tab === "vouchers" || (tab === "rp" && month !== null);

  const pickTab = (next: Tab) => {
    // The other tabs, and the file with everything, are for the whole year.
    if (!WITH_MONTH.includes(next)) setMonth(null);
    window.history.replaceState(null, "", `${window.location.pathname}?tab=${next}`);
  };

  const exportExcel = async (kind: FileKind = "excel") => {
    setExporting(true);
    try {
      const society = data.society.name || "Society";
      const title = (name: string) => [society, `${name} – ${fy}`];
      const { dues, register, receiptCheck, voucherCheck } = report;
      const moneyRows = rpRows(shown.money.rp, shown.money.rpBanks).map((r) => r.slice(0, 4) as ExcelCell[]);
      const money: ExcelTable = {
        sheet: "Receipts & Payments",
        title: [society, "Receipts and Payments Account", moneyPeriod],
        columns: [
          { header: "Receipts", width: 36 },
          { header: "Amount", money: true },
          { header: "Payments", width: 36 },
          { header: "Amount", money: true },
        ],
        rows: moneyRows.slice(0, -1),
        footer: moneyRows.slice(-1),
      };
      const given = listTable("given", shown.given, society, listPeriod, now);
      const vouchers = listTable("vouchers", shown.vouchers, society, listPeriod, now, payeeOf);
      const all = (): ExcelTable[] => [
        money,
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
            `${monthName(r.month)}${r.upcoming ? " (upcoming)" : ""}`,
            ...register.heads.map((h) => r.byHead[h.id] || 0),
            r.interest,
            r.total,
            r.received,
            r.upcoming ? null : r.closing,
          ]),
          footer: [
            ...(yearOver
              ? []
              : [
                  [
                    `Up to ${formatDate(asOf)}`,
                    ...register.heads.map((h) => register.soFar.byHead[h.id] || 0),
                    register.soFar.interest,
                    register.soFar.total,
                    register.soFar.received,
                    null,
                  ],
                ]),
            [
              yearOver ? "Total" : "Whole year",
              ...register.heads.map((h) => register.rows.reduce((s, r) => s + (r.byHead[h.id] || 0), 0)),
              register.rows.reduce((s, r) => s + r.interest, 0),
              register.rows.reduce((s, r) => s + r.total, 0),
              register.rows.reduce((s, r) => s + r.received, 0),
              null,
            ],
          ],
        },
        given,
        vouchers,
        numbersTable(receiptCheck, "Receipt numbers", title("Receipt number check"), chartFor(data)),
        ...cancelledTables(receiptCheck, "receipt", title),
        numbersTable(voucherCheck, "Voucher numbers", title("Voucher number check")),
        ...cancelledTables(voucherCheck, "voucher", title),
        {
          sheet: "Checks",
          title: title(`Checks (as on ${formatDate(now)})`),
          columns: [{ header: "", width: 14 }, { header: "Point", width: 36 }, { header: "Details", width: 70 }],
          rows: CHECK_GROUPS.flatMap((g) => report.checks.filter((c) => c.tone === g.tone).map((c) => [g.title, c.title, c.detail])),
        },
      ];
      const tables = !ownFile ? all() : [tab === "given" ? given : tab === "vouchers" ? vouchers : money];
      await saveTables(kind, tables, fileName(data.society.name, ownFile ? TABS.find((t) => t.key === tab)?.label || "" : "Reports", ownFile ? listPeriod : fy));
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
                <Icon name="file" /> {exporting ? "Preparing…" : ownFile ? "Word" : "Word (all)"}
              </button>
              <AutoDownload run={() => exportExcel("word")} />
              <button type="button" className="btn btn-secondary" onClick={() => exportExcel("excel")} disabled={exporting}>
                <Icon name="download" /> {exporting ? "Preparing…" : ownFile ? "Excel" : "Excel (all)"}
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

      {tab === "checks" && (
        <>
          <div className="print-only mb-4">
            <DocumentHeader society={data.society} title="Checks" subtitle={`${fy}, as on ${formatDate(now)}`} />
          </div>
          <ChecksView checks={report.checks} linkFor={linkFor} onTab={pickTab} />
        </>
      )}

      {WITH_MONTH.includes(tab) && (
        <div className="no-print mb-4 w-full sm:w-60">
          <Field label="Month" htmlFor="statement-month">
            <select id="statement-month" className="input" value={month ?? ""} onChange={(e) => setMonth(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Whole year</option>
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthName(m)}
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}

      {tab === "rp" && (
        <ReportSheet
          data={data}
          title="Receipts and payments account"
          subtitle={moneyPeriod}
          note={`Money actually received and paid, by head. Money moved between cash and bank${
            report.severalBanks ? ", or between bank accounts," : ""
          } is left out: it is neither.`}
        >
          <RPTable rows={rpRows(shown.money.rp, shown.money.rpBanks)} />
          {Math.abs(shown.money.rp.contraNet) > 0.004 && (
            <div className="mt-3 no-print">
              <Alert tone="warning" title={`Money moved between cash and bank was entered on one side only (${formatMoney(Math.abs(shown.money.rp.contraNet))})`}>
                Enter the other side in Money in &amp; out: money out of one, money into the other.
              </Alert>
            </div>
          )}
        </ReportSheet>
      )}

      {tab === "given" && (
        <ReportSheet data={data} title="Receipts given" subtitle={listPeriod} note="In the order of the receipt numbers, to compare with the counterfoils.">
          <NumberedTable table={listTable("given", shown.given, "", listPeriod, now)} empty="No receipts in this period" />
        </ReportSheet>
      )}

      {tab === "vouchers" && (
        <ReportSheet data={data} title="Payment vouchers" subtitle={listPeriod} note="In the order of the voucher numbers, to compare with the vouchers and bills. Money moved between cash and bank is here only if it has a voucher number.">
          <NumberedTable table={listTable("vouchers", shown.vouchers, "", listPeriod, now, payeeOf)} empty="No payments in this period" />
          <p className="no-print mt-3 text-sm text-slate-600">
            The vouchers themselves, to sign and file, are in{" "}
            <Link href={`${base}/transactions/vouchers`} className="link">
              Print vouchers
            </Link>
            .
          </p>
          <h3 className="mb-2 mt-6 font-semibold text-slate-900">Voucher numbers of the whole year</h3>
          <NumbersView check={report.voucherCheck} what="voucher" base={base} />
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
            <EmptyState icon="receipt" title="No charges set" description="Enter what the members are charged in Bills → Charges & interest." />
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
          wide
          note="What was charged to members each month, by head, and what they paid in that month."
        >
          <RegisterTable register={report.register} writtenOff={report.dues.writtenOff} asOf={yearOver ? null : asOf} />
        </ReportSheet>
      )}

      {tab === "receipts" && (
        <ReportSheet
          data={data}
          title="Receipt number check"
          subtitle={fy}
          note="Every receipt should have its own number, with none left out in a receipt book. The auditor asks about missing ones, such as spoilt or cancelled receipts."
        >
          <NumbersView check={report.receiptCheck} what="receipt" base={base} chart={chartFor(data)} />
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
  wide,
  children,
}: {
  data: ReturnType<typeof useYearData>;
  title: string;
  subtitle?: string;
  note?: string;
  /** Printed sideways. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={`card print-sheet p-4 sm:p-6 ${wide ? "print-wide" : ""}`}>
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

const CHECK_GROUPS = [
  { tone: "warning", title: "To put right", icon: "alert", look: "bg-amber-50 text-amber-600" },
  { tone: "info", title: "To look at", icon: "info", look: "bg-blue-50 text-blue-600" },
  { tone: "ok", title: "In order", icon: "check", look: "bg-emerald-50 text-emerald-600" },
] as const;

function ChecksView({
  checks,
  linkFor,
  onTab,
}: {
  checks: ComplianceCheck[];
  linkFor: (path: string) => string;
  onTab: (tab: Tab) => void;
}) {
  return (
    <div className="space-y-6">
      {CHECK_GROUPS.map((g) => {
        const own = checks.filter((c) => c.tone === g.tone);
        if (!own.length) return null;
        return (
          <section key={g.tone} aria-label={g.title} className="space-y-3">
            <h2 className="text-lg font-semibold text-slate-900 print:break-after-avoid">
              {g.title} <span className="font-normal text-slate-500">({own.length})</span>
            </h2>
            {own.map((c) => (
              <div key={c.id} className="card print-keep flex flex-wrap items-start gap-3 p-4 sm:flex-nowrap">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${g.look}`}>
                  <Icon name={g.icon} className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1 basis-3/4 sm:basis-0">
                  <p className="font-semibold text-slate-900">{c.title}</p>
                  <p className="mt-0.5 break-words text-sm text-slate-600">{c.detail}</p>
                </div>
                {c.link &&
                  (c.link.path.startsWith("/statements?tab=") ? (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm no-print ml-12 shrink-0 sm:ml-0 sm:self-center"
                      onClick={() => onTab(c.link!.path.split("=")[1] as Tab)}
                    >
                      {c.link.label}
                    </button>
                  ) : (
                    <Link href={linkFor(c.link.path)} className="btn btn-secondary btn-sm no-print ml-12 shrink-0 sm:ml-0 sm:self-center">
                      {c.link.label}
                    </Link>
                  ))}
              </div>
            ))}
          </section>
        );
      })}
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
  if (rp.contraNet > 0.004) left.push(["Moved between cash and bank, one side only", rp.contraNet]);
  const right: Array<[string, number | null, boolean?]> = [
    ...rp.payments.map((p) => [p.head, p.amount] as [string, number]),
  ];
  if (rp.contraNet < -0.004) right.push(["Moved between cash and bank, one side only", -rp.contraNet]);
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
        <tfoot className="print:table-row-group">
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
    ["Add: charged to members", null],
    ...d.demandByHead.map((h) => [`   ${h.name}`, h.amount] as [string, number]),
  ];
  if (d.interest > 0) rows.push(["Add: interest on late payment", d.interest]);
  if (d.reversals > 0) rows.push(["Add: receipts reversed / advances refunded", d.reversals]);
  rows.push(["Less: received from members", neg(d.receipts)]);
  if (d.writtenOff > 0) rows.push(["Less: dues written off, interest taken off", neg(d.writtenOff)]);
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
            Edit these entries in Money in &amp; out and pick the member, so they count in that member&apos;s dues.
          </p>
        </div>
      )}
    </div>
  );
}

function RegisterTable({
  register,
  writtenOff,
  asOf,
}: {
  register: ReturnType<typeof buildDemandRegister>;
  writtenOff: number;
  /** Today, in a year that isn't over. */
  asOf: number | null;
}) {
  const { heads, rows } = register;
  const total = (pick: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + pick(r), 0);
  const showInterest = rows.some((r) => r.interest > 0);
  if (heads.length === 0) {
    return <EmptyState icon="receipt" title="No charges yet" description="Enter what the members are charged in Bills → Charges & interest." />;
  }
  return (
    <div className="overflow-x-auto print:overflow-visible">
      <table className="table min-w-[44rem] border border-slate-200 print:min-w-0 print:text-[8.5pt] print:[&_td]:px-1.5 print:[&_th]:whitespace-normal print:[&_th]:px-1.5">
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
        <tfoot className="print:table-row-group">
          {asOf !== null && (
            <tr>
              <td>Up to {formatDate(asOf)}</td>
              {heads.map((h) => (
                <td key={h.id} className="num">
                  {formatAmount(register.soFar.byHead[h.id] || 0)}
                </td>
              ))}
              {showInterest && <td className="num">{formatAmount(register.soFar.interest)}</td>}
              <td className="num">{formatAmount(register.soFar.total)}</td>
              <td className="num">{formatAmount(register.soFar.received)}</td>
              <td />
            </tr>
          )}
          <tr>
            <td>{asOf === null ? "Total" : "Whole year"}</td>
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
        received so far{writtenOff > 0 && ` − what was written off or taken off (${formatAmount(writtenOff)} in the year)`}, for all members together (&ldquo;adv.&rdquo; = members have paid ahead).
      </p>
    </div>
  );
}

/** "Cheque 123456", "UPI 5123…" */
const howPaid = (t: YearTransaction) =>
  [PAYMENT_METHOD_LABELS[t.paymentMethod || ""] || t.paymentMethod, t.paymentMethod === "cheque" ? t.chequeNumber : t.paymentRef].filter(Boolean).join(" ");

/** The receipts given or the payment vouchers, one line each, for the page and the files. */
function listTable(
  kind: "given" | "vouchers",
  { rows, total, others }: { rows: Array<NumberedLine<YearTransaction>>; total: number; others: number },
  society: string,
  period: string,
  now: number,
  payeeOf?: (t: YearTransaction) => string,
): ExcelTable {
  const given = kind === "given";
  const later = rows.filter((r) => r.entry.date > now && !r.entry.cancelled);
  const name = (t: YearTransaction) =>
    `${(given ? t.memberName : payeeOf?.(t)) || ""}${
      t.cancelled ? ` (cancelled${t.cancelled.reason ? `: ${t.cancelled.reason}` : ""})` : given && t.type === "debit" ? (t.paymentMethod === "cheque" ? " (cheque returned)" : " (taken back)") : ""
    }`.trim();
  return {
    sheet: given ? "Receipts given" : "Payment vouchers",
    title: [society, `${given ? "Receipts given" : "Payment vouchers"} – ${period}`],
    columns: [
      { header: given ? "Receipt no." : "Voucher no.", width: 14 },
      { header: "Date", width: 12, nowrap: true },
      { header: given ? "Received from" : "Paid to", width: 30 },
      { header: given ? "Head" : "For", width: given ? 26 : 34 },
      { header: "How paid", width: 20 },
      { header: "Amount (₹)", money: true },
    ],
    rows: rows.map(({ entry: t, number, amount }): ExcelCell[] => [
      number || "No number",
      formatDate(t.date),
      name(t),
      [(given ? t.incomeType : t.expenseType) || "No head", !given && t.reason?.trim()].filter(Boolean).join(" – "),
      howPaid(t),
      t.cancelled ? null : amount,
    ]),
    footer: [[`Total (${rows.length})`, "", "", "", "", total]],
    notes: [
      ...(others ? [`Money that came without a receipt, such as bank interest, is not in this list: ${formatMoney(others)}.`] : []),
      ...(later.length
        ? [`${later.length} of these ${later.length === 1 ? "is" : "are"} dated after today (${formatMoney(later.reduce((sum, r) => sum + r.amount, 0))}); the receipts and payments account doesn't have ${later.length === 1 ? "it" : "them"} yet.`]
        : []),
    ],
  };
}

function NumberedTable({ table, empty }: { table: ExcelTable; empty: string }) {
  if (!table.rows.length) return <EmptyState icon="receipt" title={empty} />;
  const cells = (row: ExcelCell[]) =>
    row.map((v, i) => (
      <td key={i} className={table.columns[i].money ? "num" : table.columns[i].nowrap ? "whitespace-nowrap" : ""}>
        {typeof v === "number" ? formatAmount(v) : v}
      </td>
    ));
  return (
    <>
      <div className="overflow-x-auto print:overflow-visible">
        <table className="table min-w-[44rem] border border-slate-200 print:min-w-0 print:text-[8.5pt] print:[&_td]:px-1.5 print:[&_th]:px-1.5">
          <thead>
            <tr>
              {table.columns.map((c) => (
                <th key={c.header} className={c.money ? "num" : ""}>
                  {c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, i) => (
              <tr key={i} className="print-keep">
                {cells(row)}
              </tr>
            ))}
          </tbody>
          {/* Once at the end, not at the foot of every page. */}
          <tfoot className="print:table-row-group">
            {table.footer?.map((row, i) => (
              <tr key={i}>{cells(row)}</tr>
            ))}
          </tfoot>
        </table>
      </div>
      {table.notes?.map((n) => (
        <p key={n} className="mt-2 text-xs text-slate-500">
          {n}
        </p>
      ))}
    </>
  );
}

/** Missing numbers can be told only within a series. */
const missingText = (check: ReceiptCheck) => (check.gapCount ? String(check.gapCount) : check.list.length ? "None" : "Not checked");

/** The words of the number check: for receipts, and for vouchers. */
const WORDS = {
  receipt: {
    number: "Receipt no.",
    name: "Received from",
    nameOf: (t: DuesTransaction) => t.memberName || t.incomeType || "",
    cancelled: "Cancelled receipts",
    keep: "Keep the cancelled receipt (all copies) in the receipt book for the auditor.",
  },
  voucher: {
    number: "Voucher no.",
    name: "Paid to",
    nameOf: (t: DuesTransaction) => t.payee || t.reason || t.expenseType || "",
    cancelled: "Cancelled vouchers",
    keep: "Keep the cancelled voucher with the others, in its place, for the auditor.",
  },
};

/** The cancelled receipts, or vouchers, as a table for the files; none when nothing was cancelled. */
function cancelledTables({ cancelled }: ReceiptCheck, what: keyof typeof WORDS, title: (name: string) => string[]): ExcelTable[] {
  if (!cancelled.length) return [];
  const words = WORDS[what];
  return [
    {
      sheet: words.cancelled,
      title: title(words.cancelled),
      columns: [{ header: words.number, width: 14 }, { header: "Date", width: 12 }, { header: words.name, width: 28 }, { header: "Amount", money: true }, { header: "Reason", width: 34 }],
      rows: cancelled.map((t) => [t.receiptNumber || "", formatDate(t.date), words.nameOf(t), Number(t.amount) || 0, t.cancelled?.reason || ""]),
    },
  ];
}

/** The number check as a table for the files. */
function numbersTable(check: ReceiptCheck, sheet: string, title: string[], chart?: ChartConfig): ExcelTable {
  const receipts = sheet === "Receipt numbers";
  const without = receipts ? receiptsWithoutNumber(check, chart) : [];
  const line = (t: ReceiptCheck["odd"][number]) =>
    `${formatDate(t.date)} ${t.memberName || t.payee || t.incomeType || t.expenseType || ""} ${formatMoney(Number(t.amount) || 0)}`;
  return {
    sheet,
    title,
    columns: [{ header: "Check", width: 30 }, { header: "Details", width: 70 }],
    rows: [
      ["Series", check.list.length ? check.list.map(seriesText).join("; ") : "No numbers that follow each other"],
      ["Missing numbers", `${missingText(check)}${check.gapCount ? `: ${check.gaps.join(", ")}${check.gapCount > check.gaps.length ? " …" : ""}` : ""}`],
      ...check.duplicates.map((d): ExcelCell[] => [`Used twice: ${d.number}`, d.entries.map(line).join("; ")]),
      ...numbersBeside(check).map((x): ExcelCell[] => [x.what, x.numbers]),
      ...check.odd.map((t): ExcelCell[] => [`Far from the others, or not a number: ${t.receiptNumber}`, line(t)]),
      ...(without.length
        ? without.map((t): ExcelCell[] => ["Without a number", line(t)])
        : [["Without a number", !receipts && check.withoutNumber.length ? `${check.withoutNumber.length}, at the end of the list of payment vouchers` : "None"]]),
    ],
  };
}

function NumbersView({ check, what, base, chart }: { check: ReceiptCheck; what: keyof typeof WORDS; base: string; chart?: ChartConfig }) {
  const receipts = what === "receipt";
  const words = WORDS[what];
  const nameOf = (t: DuesTransaction) => words.nameOf(t) || "—";
  // Payments without one are in the list above, at its end.
  const without = receipts ? receiptsWithoutNumber(check, chart) : [];
  const rest = check.withoutNumber.length - without.length;
  return (
    <div className="space-y-5 text-sm">
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 p-3">
          <dt className="text-slate-500">Series</dt>
          <dd className="mt-0.5 font-semibold text-slate-900">
            {check.list.length ? check.list.map((s) => <span key={seriesText(s)} className="block">{seriesText(s)}</span>) : "No numbers that follow each other"}
          </dd>
        </div>
        <div className="rounded-lg border border-slate-200 p-3">
          <dt className="text-slate-500">Missing in the series</dt>
          <dd className={`mt-0.5 font-semibold ${check.gapCount ? "text-amber-700" : check.list.length ? "text-emerald-700" : "text-slate-900"}`}>
            {missingText(check)}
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

      {numbersBeside(check).map((x) => (
        <p key={x.what} className={x.wrong ? "text-amber-700" : "text-slate-600"}>
          {x.what}: <span className="tabular font-medium">{x.numbers}</span>
        </p>
      ))}

      {check.duplicates.length > 0 && (
        <div>
          <h3 className="mb-2 font-semibold text-slate-900">Numbers used more than once</h3>
          <div className="overflow-x-auto">
            <table className="table border border-slate-200">
              <thead>
                <tr>
                  <th>{words.number}</th>
                  <th>Date</th>
                  <th>{words.name}</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {check.duplicates.flatMap((d) =>
                  d.entries.map((t, i) => (
                    <tr key={t.id}>
                      <td className="font-semibold">{i === 0 ? d.number : ""}</td>
                      <td className="whitespace-nowrap">{formatDate(t.date)}</td>
                      <td>{nameOf(t)}</td>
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
          <h3 className="mb-2 font-semibold text-slate-900">{words.cancelled}</h3>
          <div className="overflow-x-auto">
            <table className="table border border-slate-200">
              <thead>
                <tr>
                  <th>{words.number}</th>
                  <th>Date</th>
                  <th>{words.name}</th>
                  <th className="num">Amount</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {check.cancelled.map((t) => (
                  <tr key={t.id}>
                    <td className="font-semibold">{t.receiptNumber || "—"}</td>
                    <td className="whitespace-nowrap">{formatDate(t.date)}</td>
                    <td>{nameOf(t)}</td>
                    <td className="num text-slate-400 line-through">{formatMoney(Number(t.amount) || 0)}</td>
                    <td>{t.cancelled?.reason || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-xs text-slate-500">{words.keep}</p>
        </div>
      )}

      {[
        { title: "Far from the others, or not a number", entries: check.odd },
        { title: "Without a number", entries: without },
      ].map(
        ({ title, entries }) =>
          entries.length > 0 && (
            <div key={title}>
              <h3 className="mb-2 font-semibold text-slate-900">
                {title} ({entries.length})
              </h3>
              <div className="overflow-x-auto">
                <table className="table border border-slate-200">
                  <thead>
                    <tr>
                      <th>{words.number}</th>
                      <th>Date</th>
                      <th>{words.name}</th>
                      <th className="num">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.slice(0, 40).map((t) => (
                      <tr key={t.id}>
                        <td className="font-semibold">{t.receiptNumber || "—"}</td>
                        <td className="whitespace-nowrap">{formatDate(t.date)}</td>
                        <td>{nameOf(t)}</td>
                        <td className="num">{formatMoney(Number(t.amount) || 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {entries.length > 40 && <p className="mt-1 text-xs text-slate-500">and {entries.length - 40} more</p>}
            </div>
          ),
      )}
      {rest > 0 && (
        <p className="text-slate-600">
          {receipts
            ? `${rest} other ${rest === 1 ? "entry needs" : "entries need"} no receipt, such as interest from the bank.`
            : `${rest} ${rest === 1 ? "payment has" : "payments have"} no voucher number; you find ${rest === 1 ? "it" : "them"} at the end of the list.`}
        </p>
      )}

      <p className="no-print text-xs text-slate-500">
        Correct the numbers in{" "}
        <Link href={`${base}/transactions`} className="link">
          Money in &amp; out
        </Link>
        . New entries suggest the next free number and warn about numbers already used.
      </p>
    </div>
  );
}
