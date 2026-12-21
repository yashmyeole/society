"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { DocumentHeader } from "@/components/DocumentHeader";
import { TallyExport } from "@/components/TallyExport";
import { Alert, PageHeader, PageLoader } from "@/components/ui";
import { type StatementLineOut, accountInfo, accountLedger, isDebitNature } from "@/lib/accounts";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import { type ExcelTable, fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { chartFor, useAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

type View = "ie" | "bs" | "tb" | "ledger";

const VIEWS: Array<{ id: View; label: string }> = [
  { id: "ie", label: "Income & Expenditure" },
  { id: "bs", label: "Balance Sheet" },
  { id: "tb", label: "Trial balance" },
  { id: "ledger", label: "Account ledger" },
];

const fromUrl = (key: string) =>
  typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get(key);

const LIABILITY_GROUPS = ["Capital", "Funds", "Deposits received", "Members", "Current liabilities", "Other liabilities", "Suspense"];
const ASSET_GROUPS = ["Fixed assets", "Investments", "Deposits and advances", "Current assets", "Members", "Other assets", "Suspense", "Cash and bank"];

function groupLines(lines: StatementLineOut[], order: string[]) {
  const groups = new Map<string, StatementLineOut[]>();
  lines.forEach((l) => groups.set(l.group, [...(groups.get(l.group) || []), l]));
  return Array.from(groups.entries()).sort(
    (a, b) => (order.indexOf(a[0]) + 100) % 100 - ((order.indexOf(b[0]) + 100) % 100),
  );
}

export default function FinalAccountsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const accounts = useAccounts(data);
  const chart = chartFor(data);
  const [view, setView] = useState<View>(() => {
    const v = fromUrl("view");
    return v === "bs" || v === "tb" || v === "ledger" ? v : "ie";
  });
  const [account, setAccount] = useState<string>(() => fromUrl("account") || "bank");

  const openLedger = (id?: string) => {
    if (!id) return;
    setAccount(id);
    setView("ledger");
    window.scrollTo({ top: 0 });
  };

  const ledger = useMemo(
    () => (accounts ? accountLedger(accounts, account, chart) : null),
    [accounts, account, chart],
  );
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
  if (data.error || !accounts) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error || "This financial year's dates couldn't be read."}</Alert>
      </div>
    );
  }

  const asOf = formatDate(accounts.asOf);
  const fy = data.year?.year ? `FY ${data.year.year}` : "";
  const tallies = Math.abs(accounts.totalAssets - accounts.totalLiabilities) < 0.01;
  const tbDebit = accounts.trial.reduce((s, t) => s + t.debit, 0);
  const tbCredit = accounts.trial.reduce((s, t) => s + t.credit, 0);

  const exportExcel = (kind: FileKind = "excel") => {
    const tables: ExcelTable[] = [
      {
        sheet: "Income & Expenditure",
        title: [data.society.name || "Society", `Income & Expenditure account for ${fy}`, `As on ${asOf}`],
        columns: [
          { header: "Particulars", width: 46 },
          { header: "Amount", width: 18, money: true },
        ],
        rows: [
          ["Income", null],
          ...accounts.income.map((l) => [l.label, l.amount]),
          ["Total income", accounts.totalIncome],
          ["", null],
          ["Expenditure", null],
          ...accounts.expenditure.map((l) => [l.label, l.amount]),
          ["Total expenditure", accounts.totalExpenditure],
        ],
        footer: [[accounts.surplus >= 0 ? "Surplus for the year" : "Deficit for the year", Math.abs(accounts.surplus)]],
      },
      {
        sheet: "Balance Sheet",
        title: [data.society.name || "Society", `Balance Sheet as on ${asOf}`],
        columns: [
          { header: "Particulars", width: 46 },
          { header: "Amount", width: 18, money: true },
        ],
        rows: [
          ["Liabilities and funds", null],
          ...accounts.liabilities.map((l) => [l.label, l.amount]),
          ["Total", accounts.totalLiabilities],
          ["", null],
          ["Assets", null],
          ...accounts.assets.map((l) => [l.label, l.amount]),
        ],
        footer: [["Total", accounts.totalAssets]],
      },
      {
        sheet: "Trial Balance",
        title: [data.society.name || "Society", `Trial balance as on ${asOf}`],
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

  const amountRow = (l: StatementLineOut, indent = true) => (
    <tr key={l.key}>
      <td className={indent ? "pl-6" : ""}>
        {l.account ? (
          <button type="button" className="text-left hover:underline" onClick={() => openLedger(l.account)}>
            {l.label}
          </button>
        ) : (
          l.label
        )}
        {l.note && <div className="text-xs text-slate-500">{l.note}</div>}
      </td>
      <td className="num">{formatMoney(l.amount)}</td>
    </tr>
  );

  const totalRow = (label: string, amount: number, strong = false) => (
    <tr className={strong ? "border-t-2 border-slate-800" : "border-t border-slate-300"}>
      <td className="font-semibold">{label}</td>
      <td className="num font-semibold">{formatMoney(amount)}</td>
    </tr>
  );

  const headingRow = (label: string) => (
    <tr>
      <td colSpan={2} className="pt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </td>
    </tr>
  );

  const sheet = (title: string, body: React.ReactNode) => (
    <article className="card print-sheet p-4 sm:p-6">
      <div className="mb-4">
        <DocumentHeader society={data.society} title={title} subtitle={`${fy} · as on ${asOf}`} />
      </div>
      {body}
    </article>
  );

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
              <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                <Icon name="printer" /> Print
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
        <div className="mb-5 flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1" role="tablist" aria-label="Statement">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              className={`flex-1 rounded-lg px-3 py-2 text-sm font-medium ${
                view === v.id ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
              }`}
              onClick={() => setView(v.id)}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {view === "ie" &&
        sheet(
          "Income & Expenditure",
          <table className="table text-sm">
            <tbody>
              {headingRow("Income")}
              {accounts.income.length === 0 ? (
                <tr>
                  <td className="pl-6 text-slate-500">None</td>
                  <td className="num">—</td>
                </tr>
              ) : (
                accounts.income.map((l) => amountRow(l))
              )}
              {totalRow("Total income", accounts.totalIncome)}
              {headingRow("Expenditure")}
              {accounts.expenditure.length === 0 ? (
                <tr>
                  <td className="pl-6 text-slate-500">None</td>
                  <td className="num">—</td>
                </tr>
              ) : (
                accounts.expenditure.map((l) => amountRow(l))
              )}
              {totalRow("Total expenditure", accounts.totalExpenditure)}
              <tr className="border-t-2 border-slate-800">
                <td className="font-bold">
                  {accounts.surplus >= 0 ? "Surplus for the year" : "Deficit for the year"}
                  <div className="text-xs font-normal text-slate-500">Carried to the Income &amp; expenditure account in the balance sheet</div>
                </td>
                <td className={`num font-bold ${accounts.surplus >= 0 ? "text-emerald-700" : "text-red-600"}`}>
                  {formatMoney(Math.abs(accounts.surplus))}
                </td>
              </tr>
            </tbody>
          </table>,
        )}

      {view === "bs" &&
        sheet(
          "Balance Sheet",
          <>
            <table className="table text-sm">
              <tbody>
                {headingRow("Liabilities and funds")}
                {groupLines(accounts.liabilities, LIABILITY_GROUPS).map(([group, lines]) => (
                  <GroupRows key={group} group={group} lines={lines} render={amountRow} />
                ))}
                {totalRow("Total", accounts.totalLiabilities, true)}
                {headingRow("Assets")}
                {groupLines(accounts.assets, ASSET_GROUPS).map(([group, lines]) => (
                  <GroupRows key={group} group={group} lines={lines} render={amountRow} />
                ))}
                {totalRow("Total", accounts.totalAssets, true)}
              </tbody>
            </table>
            <p className={`mt-3 text-sm ${tallies ? "text-emerald-700" : "text-red-600"}`}>
              {tallies
                ? "Both sides agree."
                : `The two sides differ by ${formatMoney(accounts.totalAssets - accounts.totalLiabilities)}. Check the adjustments.`}
            </p>
            <div className="print-only mt-12 grid grid-cols-3 gap-6 text-center text-sm">
              <span className="border-t border-slate-400 pt-1">Secretary</span>
              <span className="border-t border-slate-400 pt-1">Treasurer</span>
              <span className="border-t border-slate-400 pt-1">Chairman</span>
            </div>
          </>,
        )}

      {view === "tb" &&
        sheet(
          "Trial balance",
          <div className="overflow-x-auto">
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
                {accounts.trial.map((t) => (
                  <tr key={`${t.info.id}:${t.info.name}`}>
                    <td>
                      <button type="button" className="text-left hover:underline" onClick={() => openLedger(t.info.id)}>
                        {t.info.name}
                      </button>
                    </td>
                    <td className="text-slate-500">{t.info.group}</td>
                    <td className="num">{t.debit ? formatMoney(t.debit) : ""}</td>
                    <td className="num">{t.credit ? formatMoney(t.credit) : ""}</td>
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-800 font-semibold">
                  <td>Total</td>
                  <td />
                  <td className="num">{formatMoney(tbDebit)}</td>
                  <td className="num">{formatMoney(tbCredit)}</td>
                </tr>
              </tbody>
            </table>
          </div>,
        )}

      {view === "ledger" && ledger && (
        <>
          <div className="no-print mb-4 max-w-md">
            <label className="label" htmlFor="ledger-account">
              Account
            </label>
            <select id="ledger-account" className="input" value={account} onChange={(e) => setAccount(e.target.value)}>
              {accountList.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.group})
                </option>
              ))}
            </select>
          </div>
          {sheet(
            `Ledger: ${accountInfo(account, chart).name}`,
            <div className="overflow-x-auto">
              <table className="table text-sm">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Particulars</th>
                    <th className="num">Debit</th>
                    <th className="num">Credit</th>
                    <th className="num">Balance</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td />
                    <td className="font-medium">Opening balance</td>
                    <td />
                    <td />
                    <td className="num">{drCr(ledger.opening)}</td>
                  </tr>
                  {ledger.rows.map((r, i) => (
                    <tr key={`${r.posting.ref}:${i}`}>
                      <td className="whitespace-nowrap">{formatDate(r.posting.date)}</td>
                      <td>
                        {r.posting.narration}
                        {r.others.length > 0 && (
                          <div className="text-xs text-slate-500">
                            {r.debit ? "from" : "to"} {r.others.join(", ")}
                          </div>
                        )}
                      </td>
                      <td className="num">{r.debit ? formatMoney(r.debit) : ""}</td>
                      <td className="num">{r.credit ? formatMoney(r.credit) : ""}</td>
                      <td className="num">{drCr(r.balance)}</td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-slate-800 font-semibold">
                    <td />
                    <td>Closing balance</td>
                    <td />
                    <td />
                    <td className="num">{drCr(ledger.closing)}</td>
                  </tr>
                </tbody>
              </table>
              <p className="mt-2 text-xs text-slate-500">
                Dr = debit balance ({isDebitNature(accountInfo(account, chart).type) ? "normal for this account" : "unusual for this account"}), Cr = credit balance.
              </p>
            </div>,
          )}
        </>
      )}
    </div>
  );
}

function drCr(n: number) {
  if (Math.abs(n) < 0.005) return "Nil";
  return `${formatMoney(Math.abs(n))} ${n > 0 ? "Dr" : "Cr"}`;
}

function GroupRows({
  group,
  lines,
  render,
}: {
  group: string;
  lines: StatementLineOut[];
  render: (l: StatementLineOut, indent?: boolean) => React.ReactNode;
}) {
  if (lines.length === 1 && lines[0].label.toLowerCase().startsWith(group.toLowerCase().slice(0, 6))) {
    return <>{render(lines[0], false)}</>;
  }
  const total = lines.reduce((s, l) => s + l.amount, 0);
  return (
    <>
      <tr>
        <td className="font-medium text-slate-800">{group}</td>
        <td className="num text-slate-500">{lines.length > 1 ? formatMoney(total) : ""}</td>
      </tr>
      {lines.map((l) => render(l))}
    </>
  );
}
