"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Alert, Badge, PageHeader, PageLoader, Section } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import {
  type ChartConfig,
  type HeadKind,
  RESERVE,
  TDS_PAID_HEAD,
  accountChoices,
  accountInfo,
  defaultHeadAccount,
  headKey,
  isFixedHead,
  unpaidOfLastYear,
} from "@/lib/accounts";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatMoney } from "@/lib/format";
import { INTEREST_HEAD_NAME, countedIncomeHeads, isInterestOn } from "@/lib/memberDues";
import { PREVIOUS_DUES_HEAD, expenseTypeOptions, incomeTypeOptions } from "@/lib/transactionHeads";
import { useYearData } from "@/lib/useYearData";

const unique = (list: string[]) => Array.from(new Set(list.filter(Boolean)));

/** Where each income and expense head goes in the final accounts. */
export default function HeadsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { canEditSociety } = useYearAccess();
  const chart: ChartConfig = data.chart;
  const locked = !!data.year?.lock;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fy = data.year?.year ? `FY ${data.year.year}` : "this year";

  const duesHeads = useMemo(() => countedIncomeHeads(data.demands), [data.demands]);

  // Amount of each head this year, to show next to it.
  const amounts = useMemo(() => {
    const m = new Map<string, number>();
    const add = (k: string, v: number) => m.set(k, (m.get(k) || 0) + v);
    data.transactions.forEach((t) => {
      const amount = Number(t.amount) || 0;
      if (t.transactionType === "income") add(`income:${t.incomeType || ""}`, t.type === "debit" ? -amount : amount);
      else add(`expense:${t.expenseType || ""}`, amount);
    });
    const names = new Map(data.demands.map((h) => [h.id, h.name]));
    data.statements.forEach((st) =>
      st.rows.forEach((r) => {
        if (r.kind !== "demand") return;
        add(`demand:${r.headId === "interest" ? INTEREST_HEAD_NAME : names.get(r.headId || "") || "Maintenance"}`, r.debit);
      }),
    );
    return m;
  }, [data.transactions, data.demands, data.statements]);

  const unpaid = useMemo(
    () =>
      unpaidOfLastYear({ chart, opening: data.year?.openingBalances, journals: data.year?.journals, transactions: data.transactions }).items,
    [chart, data.year, data.transactions],
  );
  const heads: Record<HeadKind, string[]> = useMemo(
    () => ({
      demand: unique([
        ...data.demands.map((h) => h.name),
        ...(isInterestOn(data.interest) ? [INTEREST_HEAD_NAME] : []),
      ]),
      income: unique([
        ...incomeTypeOptions.map((o) => o.value),
        ...data.transactions.filter((t) => t.transactionType === "income").map((t) => t.incomeType || ""),
      ]),
      expense: unique([
        ...expenseTypeOptions.map((o) => o.value),
        TDS_PAID_HEAD,
        ...data.transactions.filter((t) => t.transactionType === "expense").map((t) => t.expenseType || ""),
        // Paying an unpaid amount of last year under its own name: that has its place already.
      ]).filter((name) => !unpaid.some((u) => u.own && u.head === name)),
    }),
    [data.demands, data.interest, data.transactions, unpaid],
  );

  const choices = useMemo(() => accountChoices(chart), [chart]);

  const setHead = async (kind: HeadKind, name: string, value: string) => {
    const key = headKey(kind, name);
    const before = chart.heads?.[key] || defaultHeadAccount(kind, name, chart);
    const stored = value === defaultHeadAccount(kind, name, chart) ? null : value;
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`societies/${societyId}/accounts/heads/${key}`]: stored },
        {
          societyId,
          yearId,
          action: "update",
          entity: "accounts",
          entityId: key,
          summary: `${name}: now ${describeTarget(kind, value, chart)} (was ${describeTarget(kind, before, chart)})`,
          before: { account: before },
          after: { account: value },
        },
      );
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!data.ready && !data.error) return <div className="page"><PageLoader /></div>;
  if (data.error) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error}</Alert>
      </div>
    );
  }

  const headTable = (kind: HeadKind, title: string, description: string) => (
    <Section title={title} description={description} flush>
      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Head</th>
              <th className="num">{fy}</th>
              <th>Goes to</th>
            </tr>
          </thead>
          <tbody>
            {heads[kind].map((name) => {
              const fixed = isFixedHead(kind, name, duesHeads);
              const stored = chart.heads?.[headKey(kind, name)] || defaultHeadAccount(kind, name, chart);
              const amount = amounts.get(`${kind}:${name}`) || 0;
              return (
                <tr key={name}>
                  <td className="font-medium text-slate-900">{name}</td>
                  <td className="num text-slate-600">{amount ? formatMoney(amount) : "—"}</td>
                  <td className="min-w-[16rem]">
                    {kind === "income" && name === PREVIOUS_DUES_HEAD && stored === "ie" ? (
                      <span className="text-sm text-slate-600">
                        Last year&apos;s members&apos; dues, as far as they are in the balance sheet; the rest is income{" "}
                        <Badge tone="slate">automatic</Badge>
                      </span>
                    ) : fixed ? (
                      <span className="text-sm text-slate-600">
                        Members&apos; dues <Badge tone="slate">fixed</Badge>
                      </span>
                    ) : (
                      <select
                        className="input"
                        aria-label={`Where ${name} goes`}
                        value={stored}
                        disabled={!canEditSociety || busy}
                        onChange={(e) => setHead(kind, name, e.target.value)}
                      >
                        <option value="ie">{kind === "expense" ? "Expenditure" : "Income"} (I&amp;E account)</option>
                        {kind !== "expense" && <option value={RESERVE}>Reserve fund – under its own name (balance sheet)</option>}
                        <optgroup label="Balance sheet">
                          {choices.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </optgroup>
                      </select>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Section>
  );

  return (
    <div className="page">
      <PageHeader
        title="Income & expense heads"
        description="Where each head goes in the final accounts: the year's income or expenditure, a fund, or another line of the balance sheet. The usual choice is already made; change one only if your auditor shows it elsewhere."
        actions={
          <Link href={`${base}/accounts`} className="btn btn-primary">
            <Icon name="chart" /> See final accounts
          </Link>
        }
      />
      <div className="space-y-6">
        {error && <Alert tone="danger">{error}</Alert>}
        {locked && (
          <Alert tone="info" title="This year is locked">
            Its accounts keep the choices they were locked with. Changes here apply to unlocked years.
          </Alert>
        )}

        {headTable(
          "demand",
          "Charges to members",
          "Each demand head is income of the year, unless it builds up a fund (e.g. sinking fund contribution) or the Reserve Fund (entrance fee).",
        )}
        {headTable(
          "income",
          "Income heads",
          "Receipts under these heads. Member dues heads always reduce the member's dues. Entrance fees, transfer fees and donations build the Reserve Fund.",
        )}
        {headTable(
          "expense",
          "Expense heads",
          "Payments under these heads. Choose a balance-sheet item for money that isn't spent: deposits paid, fixed deposits made, equipment bought, TDS paid.",
        )}
      </div>
    </div>
  );
}

function describeTarget(kind: HeadKind, value: string, chart: ChartConfig) {
  if (value === "ie") return kind === "expense" ? "expenditure" : "income";
  if (value === RESERVE) return "the Reserve Fund";
  return accountInfo(value, chart).name;
}
