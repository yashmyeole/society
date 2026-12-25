"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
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
import { loadSocietyRecords } from "@/lib/access";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatMoney } from "@/lib/format";
import { INTEREST_HEAD_NAME, countedIncomeHeads, isInterestOn, keepsOldDues } from "@/lib/memberDues";
import { type HeadYear, headChange, headFigures, laterYearsApart, openYearsBefore } from "@/lib/ownHeads";
import { PREVIOUS_DUES_HEAD, expenseTypeOptions, incomeTypeOptions } from "@/lib/transactionHeads";
import { chartFor, useAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

const unique = (list: string[]) => Array.from(new Set(list.filter(Boolean)));

/** Where each income and expense head goes in the final accounts. */
export default function HeadsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { canEditSociety, ownerId } = useYearAccess();
  const accounts = useAccounts(data);
  const locked = !!data.year?.lock;
  // A locked year shows what an open one would use: its own setup can't be changed.
  const chart: ChartConfig = locked ? data.chart : chartFor(data);
  /** A new place chosen for a head, while other open years have to be asked about. */
  const [change, setChange] = useState<HeadChange | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fy = data.year?.year ? `FY ${data.year.year}` : "this year";

  const duesHeads = useMemo(() => countedIncomeHeads(data.demands, keepsOldDues(data.year)), [data.demands, data.year]);

  // Each head's figure, as in the final accounts.
  const amountOf = useMemo(() => {
    if (!accounts) return () => 0;
    const charges = new Map<string, number>();
    const names = new Map(data.demands.map((h) => [h.id, h.name]));
    data.statements.forEach((st) =>
      st.rows.forEach((r) => {
        if (r.kind !== "demand" || (!accounts.yearOver && r.upcoming)) return;
        const name = r.headId === "interest" ? INTEREST_HEAD_NAME : names.get(r.headId || "") || "Maintenance";
        charges.set(name, (charges.get(name) || 0) + r.debit);
      }),
    );
    // A locked year's figures come from the setup it was locked with.
    return headFigures({ accounts, transactions: data.transactions, charges, chart: chartFor(data), duesHeads });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the chart comes from the year and the society
  }, [accounts, data.transactions, data.demands, data.statements, data.year, data.chart, duesHeads]);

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

  /** Asks first when the change could reach an earlier year that isn't locked, or a later one with a place of its own. */
  const setHead = async (kind: HeadKind, name: string, value: string) => {
    if (!ownerId) return;
    setBusy(true);
    setError("");
    try {
      const years: HeadYear[] = await loadSocietyRecords<Omit<HeadYear, "id">>("financialYears", societyId, ownerId);
      const before = openYearsBefore(years, yearId);
      const later = laterYearsApart(years, yearId, kind, name, value, data.chart);
      const next: HeadChange = { kind, name, value, years, before, later, earlierToo: false, laterToo: false };
      if (before.length || later.length) setChange(next);
      else await saveHead(next);
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const saveHead = async ({ kind, name, value, years, before, later, earlierToo, laterToo }: HeadChange) => {
    const key = headKey(kind, name);
    const was = chart.heads?.[key] || defaultHeadAccount(kind, name, chart);
    const from = !before.length ? "" : earlierToo ? `, also in ${yearsText(before)}` : `, from ${fy} on`;
    const reach = `${from}${later.length ? `, ${laterToo ? "also" : "not"} in ${yearsText(later)}` : ""}`;
    setBusy(true);
    setError("");
    try {
      await saveChanges(headChange({ societyId, years, yearId, kind, name, value, chart: data.chart, earlierToo, laterToo }), {
        societyId,
        yearId,
        action: "update",
        entity: "accounts",
        entityId: key,
        summary: `${name}: now ${describeTarget(kind, value, chart)} (was ${describeTarget(kind, was, chart)})${reach}`,
        before: { account: was },
        after: { account: value },
      });
      setChange(null);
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
              <th className="num">
                {fy}
                {accounts && !accounts.yearOver ? ", so far" : ""}
              </th>
              <th>Goes to</th>
            </tr>
          </thead>
          <tbody>
            {heads[kind].map((name) => {
              const fixed = isFixedHead(kind, name, duesHeads);
              const stored = chart.heads?.[headKey(kind, name)] || defaultHeadAccount(kind, name, chart);
              const amount = amountOf(kind, name);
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
                        {kind === "expense" && <option value="generalFund">Out of the society&apos;s surplus, not an expense (balance sheet)</option>}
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
        {error && !change && <Alert tone="danger">{error}</Alert>}
        {locked && (
          <Alert tone="info" title="This year is locked">
            Its accounts keep the choices they were locked with. Changes here apply to the years after it that aren&apos;t
            locked.
          </Alert>
        )}

        {headTable(
          "demand",
          "Charges to members",
          "What members are billed for maintenance and services is income of the year. Sinking fund and repair fund charges must go to their fund, not to income: choose the fund here. Entrance and transfer fees go to the Reserve Fund.",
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

      <Modal isOpen={!!change} onClose={() => setChange(null)} title={change?.before.length ? "From which year?" : "In which years?"}>
        {change && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void saveHead(change);
            }}
          >
            <p className="text-sm text-slate-700">
              “{change.name}” will go to {describeTarget(change.kind, change.value, chart)}.
            </p>
            {change.before.length > 0 && (
              <YearsQuestion
                name="head-from"
                years={change.before}
                stays={`From ${fy} on`}
                too={change.earlierToo}
                onChange={(earlierToo) => setChange({ ...change, earlierToo })}
              />
            )}
            {change.later.length > 0 && (
              <YearsQuestion
                name="head-until"
                years={change.later}
                apart
                stays={`Not in ${yearsText(change.later)}`}
                too={change.laterToo}
                onChange={(laterToo) => setChange({ ...change, laterToo })}
              />
            )}
            {error && <Alert tone="danger">{error}</Alert>}
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button type="button" className="btn btn-secondary" onClick={() => setChange(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

interface HeadChange {
  kind: HeadKind;
  name: string;
  value: string;
  years: HeadYear[];
  /** Open years before this one, and later ones where the head has another place. */
  before: HeadYear[];
  later: HeadYear[];
  earlierToo: boolean;
  laterToo: boolean;
}

/** Whether other open years get the new place too. `apart`: the head has another place there already. */
function YearsQuestion({
  name,
  years,
  apart = false,
  stays,
  too,
  onChange,
}: {
  name: string;
  years: HeadYear[];
  apart?: boolean;
  stays: string;
  too: boolean;
  onChange: (too: boolean) => void;
}) {
  const many = years.length > 1;
  return (
    <div className="space-y-2">
      <p className="text-sm text-slate-700">
        {yearsText(years)} {many ? "aren't" : "isn't"} locked
        {apart ? `, and ${many ? "have" : "has"} another place for this head` : ""}, so {many ? "their" : "its"} accounts could
        change too.
      </p>
      <fieldset className="space-y-2 text-sm text-slate-700">
        <legend className="sr-only">Which years?</legend>
        <label className="flex cursor-pointer items-start gap-2">
          <input type="radio" className="mt-1" name={name} checked={!too} onChange={() => onChange(false)} />
          <span>
            <span className="font-medium text-slate-900">{stays}</span>. {yearsText(years)} {many ? "stay as they are" : "stays as it is"}.
          </span>
        </label>
        <label className="flex cursor-pointer items-start gap-2">
          <input type="radio" className="mt-1" name={name} checked={too} onChange={() => onChange(true)} />
          <span>
            <span className="font-medium text-slate-900">In {yearsText(years)} too</span>. If those accounts were printed
            already, they will no longer match the paper.
          </span>
        </label>
      </fieldset>
    </div>
  );
}

const yearsText = (years: HeadYear[]) => {
  const names = years.map((y) => `FY ${y.year || ""}`);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] || "";
};

function describeTarget(kind: HeadKind, value: string, chart: ChartConfig) {
  if (value === "ie") return kind === "expense" ? "expenditure" : "income";
  if (value === RESERVE) return "the Reserve Fund";
  if (value === "generalFund") return "the society's surplus";
  return accountInfo(value, chart).name;
}
