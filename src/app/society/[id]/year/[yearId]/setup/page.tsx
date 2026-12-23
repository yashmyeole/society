"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert, Badge, Field, PageHeader, PageLoader, Section } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import {
  ACCRUAL_ACCOUNTS,
  type ChartConfig,
  type HeadKind,
  type OpeningBalanceItem,
  TDS_PAID_HEAD,
  accountChoices,
  accountInfo,
  defaultHeadAccount,
  headKey,
  isDebitNature,
  isFixedHead,
} from "@/lib/accounts";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { bankAccountsOf, bankLedger, bankOpenings, isBankLedger } from "@/lib/banks";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { INTEREST_HEAD_NAME, countedIncomeHeads, getFinancialYearRange, isInterestOn } from "@/lib/memberDues";
import { expenseTypeOptions, incomeTypeOptions } from "@/lib/transactionHeads";
import { chartFor, useAccounts, usePreviousAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

const footerClass = "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end";

const STANDARD_FUNDS: Array<{ name: string; kind: "sinking" | "repair" | "reserve" }> = [
  { name: "Sinking fund", kind: "sinking" },
  { name: "Repairs and maintenance fund", kind: "repair" },
  { name: "Reserve fund", kind: "reserve" },
];

const unique = (list: string[]) => Array.from(new Set(list.filter(Boolean)));

export default function AccountsSetupPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { canEdit, canEditSociety } = useYearAccess();
  const accounts = useAccounts(data);
  const previous = usePreviousAccounts(data);
  const chart: ChartConfig = data.chart;
  const locked = !!data.year?.lock;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const range = getFinancialYearRange(data.year?.year);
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
      ]),
    }),
    [data.demands, data.interest, data.transactions],
  );

  const choices = useMemo(() => accountChoices(chart), [chart]);

  const setHead = async (kind: HeadKind, name: string, value: string) => {
    const key = headKey(kind, name);
    const before = chart.heads?.[key] || defaultHeadAccount(kind, name);
    const stored = value === defaultHeadAccount(kind, name) ? null : value;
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

  // ---- funds and other accounts ----------------------------------------------
  const [accountForm, setAccountForm] = useState<{
    kind: "fund" | "custom";
    id?: string;
    name: string;
    side: "asset" | "liability";
  } | null>(null);

  const saveAccount = async (e?: React.FormEvent, preset?: { name: string; kind: string }) => {
    e?.preventDefault();
    const form = preset ? { kind: "fund" as const, name: preset.name, side: "liability" as const } : accountForm;
    if (!form || !form.name.trim()) {
      setError("Enter a name.");
      return;
    }
    const isFund = form.kind === "fund";
    const id = (form as { id?: string }).id || newKey(`societies/${societyId}/accounts/${isFund ? "funds" : "custom"}`);
    const path = `societies/${societyId}/accounts/${isFund ? "funds" : "custom"}/${id}`;
    const existing = isFund ? chart.funds?.[id] : chart.custom?.[id];
    const record = isFund
      ? { ...(existing || {}), name: form.name.trim(), kind: preset?.kind || (existing as { kind?: string })?.kind || "other", createdAt: existing?.createdAt || Date.now() }
      : { ...(existing || {}), name: form.name.trim(), side: form.side, createdAt: existing?.createdAt || Date.now() };
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [path]: record },
        {
          societyId,
          yearId,
          action: existing ? "update" : "create",
          entity: "accounts",
          entityId: id,
          summary: `${existing ? "Renamed" : "Added"} ${isFund ? "fund" : form.side === "asset" ? "asset account" : "liability account"} ${record.name}`,
          before: existing || null,
          after: record,
        },
      );
      setAccountForm(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const usedIn = (account: string) => {
    const where: string[] = [];
    Object.values(chart.heads || {}).forEach((v) => v === account && where.push("a head"));
    Object.values(data.year?.openingBalances || {}).forEach((o) => o.account === account && where.push("opening balances"));
    Object.values(data.year?.journals || {}).forEach(
      (j) => (j.lines || []).some((l) => l.account === account) && where.push("an adjustment"),
    );
    if ((accounts?.balances.get(account)?.closing || 0) !== 0) where.push("this year's books");
    return unique(where);
  };

  const removeAccount = async (kind: "fund" | "custom", id: string) => {
    const account = `${kind}:${id}`;
    const name = accountInfo(account, chart).name;
    const where = usedIn(account);
    if (where.length) {
      alert(`${name} is used in ${where.join(", ")}. Move those to another account first.`);
      return;
    }
    if (!window.confirm(`Remove ${name}?`)) return;
    try {
      await saveChanges(
        { [`societies/${societyId}/accounts/${kind === "fund" ? "funds" : "custom"}/${id}`]: null },
        {
          societyId,
          yearId,
          action: "delete",
          entity: "accounts",
          entityId: id,
          summary: `Removed ${kind === "fund" ? "fund" : "account"} ${name}`,
          before: kind === "fund" ? chart.funds?.[id] : chart.custom?.[id],
        },
      );
      data.reload();
    } catch (err) {
      alert(saveErrorMessage(err));
    }
  };

  // ---- opening balances --------------------------------------------------------
  const openingItems = useMemo(
    () =>
      Object.entries(data.year?.openingBalances || {})
        .map(([id, o]) => ({ ...o, id, amount: Number(o.amount) || 0 }))
        .sort((a, b) => accountInfo(a.account, chart).name.localeCompare(accountInfo(b.account, chart).name)),
    [data.year, chart],
  );
  const [openingForm, setOpeningForm] = useState<{
    id?: string;
    account: string;
    amount: string;
    head: string;
    note: string;
  } | null>(null);

  const saveOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openingForm) return;
    const amount = Number(openingForm.amount);
    if (!openingForm.account || !(Math.abs(amount) > 0)) {
      setError("Choose the account and enter the amount.");
      return;
    }
    const accrual = (ACCRUAL_ACCOUNTS as readonly string[]).includes(openingForm.account);
    const id = openingForm.id || newKey(`financialYears/${yearId}/openingBalances`);
    const record: OpeningBalanceItem = {
      account: openingForm.account,
      amount: Math.round(amount * 100) / 100,
      head: accrual && openingForm.head ? openingForm.head : null,
      note: openingForm.note.trim(),
    };
    const before = data.year?.openingBalances?.[id] || null;
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`financialYears/${yearId}/openingBalances/${id}`]: record },
        {
          societyId,
          yearId,
          action: before ? "update" : "create",
          entity: "opening",
          entityId: id,
          summary: `Opening balance ${accountInfo(record.account, chart).name}${record.note ? ` (${record.note})` : ""}: ${formatMoney(record.amount)}`,
          before,
          after: record,
        },
      );
      setOpeningForm(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const removeOpening = async (id: string) => {
    const item = data.year?.openingBalances?.[id];
    if (!item || !window.confirm(`Remove the opening balance of ${accountInfo(item.account, chart).name}?`)) return;
    try {
      await saveChanges(
        { [`financialYears/${yearId}/openingBalances/${id}`]: null },
        {
          societyId,
          yearId,
          action: "delete",
          entity: "opening",
          entityId: id,
          summary: `Removed opening balance ${accountInfo(item.account, chart).name}: ${formatMoney(Number(item.amount) || 0)}`,
          before: item,
        },
      );
      data.reload();
    } catch (err) {
      alert(saveErrorMessage(err));
    }
  };

  /** Last year's closing balances as this year's opening items. */
  const broughtForward = useMemo(() => {
    if (!previous || !data.previousYear) return [];
    const items: OpeningBalanceItem[] = [];
    const skip = new Set(["cash", "members", "contra", "generalFund"]);
    previous.balances.forEach((row, account) => {
      if (skip.has(account) || isBankLedger(account)) return;
      if (row.info.type === "income" || row.info.type === "expense") return;
      const natural = isDebitNature(row.info.type) ? row.closing : -row.closing;
      if (Math.abs(natural) < 0.005) return;
      let rest = natural;
      if ((ACCRUAL_ACCOUNTS as readonly string[]).includes(account)) {
        // Itemise by the adjustments that made them, so they turn around on 1 April.
        Object.values(data.previousYear?.journals || {}).forEach((j) => {
          if (!j.reverseNextYear) return;
          const lines = j.lines || [];
          const mine = lines.filter((l) => l.account === account);
          const other = lines.find((l) => l.account.startsWith("inc:") || l.account.startsWith("exp:"));
          mine.forEach((l) => {
            const amount = isDebitNature(row.info.type)
              ? (Number(l.debit) || 0) - (Number(l.credit) || 0)
              : (Number(l.credit) || 0) - (Number(l.debit) || 0);
            if (Math.abs(amount) < 0.005) return;
            items.push({ account, amount: Math.round(amount * 100) / 100, head: other?.account || null, note: j.narration || "" });
            rest -= amount;
          });
        });
      }
      if (Math.abs(rest) >= 0.005) items.push({ account, amount: Math.round(rest * 100) / 100, head: null, note: "" });
    });
    return items;
  }, [previous, data.previousYear]);

  const bringForward = async () => {
    if (!data.previousYear || !broughtForward.length) return;
    if (
      openingItems.length &&
      !window.confirm(
        `Replace the ${openingItems.length} opening balance item${openingItems.length === 1 ? "" : "s"} with FY ${data.previousYear.year}'s closing balances?`,
      )
    ) {
      return;
    }
    const map: Record<string, OpeningBalanceItem> = {};
    broughtForward.forEach((item) => (map[newKey(`financialYears/${yearId}/openingBalances`)] = item));
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`financialYears/${yearId}/openingBalances`]: map },
        {
          societyId,
          yearId,
          action: "update",
          entity: "opening",
          entityId: yearId,
          summary: `Opening balances brought forward from FY ${data.previousYear.year} (${broughtForward.length} items)`,
          before: data.year?.openingBalances || null,
          after: map,
        },
      );
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error || !accounts) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error || "This financial year's dates couldn't be read."}</Alert>
      </div>
    );
  }

  const membersOpening = Array.from(data.statements.values()).reduce(
    (s, st) => {
      const o = Number(st.openingDue) || 0;
      return o > 0 ? { dues: s.dues + o, advances: s.advances } : { dues: s.dues, advances: s.advances - o };
    },
    { dues: 0, advances: 0 },
  );
  const openings = bankOpenings(data.year);
  const banks = bankAccountsOf(chartFor(data), data.transactions, openings);
  const cashOpening = Number(data.year?.cashOpeningBalance) || 0;
  const generalFund = accounts.openingGeneralFund;
  const prevCash = previous?.balances.get("cash")?.closing;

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
              const stored = chart.heads?.[headKey(kind, name)] || defaultHeadAccount(kind, name);
              const amount = amounts.get(`${kind}:${name}`) || 0;
              return (
                <tr key={name}>
                  <td className="font-medium text-slate-900">{name}</td>
                  <td className="num text-slate-600">{amount ? formatMoney(amount) : "—"}</td>
                  <td className="min-w-[16rem]">
                    {fixed ? (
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
        title="Accounts setup"
        description="How the books turn into the Income & Expenditure account and the Balance Sheet: where each head goes, the society's funds, and the balances the year started with."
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
            Its accounts keep the setup they were locked with. Changes here apply to unlocked years.
          </Alert>
        )}

        {/* Opening balances */}
        <Section
          title={`Opening balances on ${range ? formatDate(range.start) : "the first day"}`}
          description="Copy these from last year's audited balance sheet. The Income & Expenditure account (accumulated surplus) is worked out as the difference."
          actions={
            canEdit && (
              <>
                {data.previousYear && broughtForward.length > 0 && (
                  <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={bringForward}>
                    <Icon name="swap" /> Bring forward from FY {data.previousYear.year}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    setError("");
                    setOpeningForm({ account: "", amount: "", head: "", note: "" });
                  }}
                >
                  <Icon name="plus" /> Add balance
                </button>
              </>
            )
          }
          flush
        >
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Notes</th>
                  <th className="num">Assets</th>
                  <th className="num">Liabilities &amp; funds</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {banks.map((b) => {
                  const opening = openings[b.id] || 0;
                  const last = previous?.balances.get(bankLedger(b.id))?.closing;
                  return (
                    <tr key={b.id}>
                      <td>{banks.length > 1 ? b.name : "Bank balance"}</td>
                      <td className="text-sm text-slate-500">
                        From the{" "}
                        <Link className="link" href={`${base}/cashbook`}>
                          cash book
                        </Link>
                        {last !== undefined && Math.abs(last - opening) > 0.004
                          ? ` · FY ${data.previousYear?.year} closed at ${formatMoney(last)}`
                          : ""}
                      </td>
                      <td className="num">{formatMoney(opening)}</td>
                      <td />
                      <td />
                    </tr>
                  );
                })}
                <tr>
                  <td>Cash in hand</td>
                  <td className="text-sm text-slate-500">
                    From the cash book
                    {prevCash !== undefined && Math.abs(prevCash - cashOpening) > 0.004
                      ? ` · FY ${data.previousYear?.year} closed at ${formatMoney(prevCash)}`
                      : ""}
                  </td>
                  <td className="num">{formatMoney(cashOpening)}</td>
                  <td />
                  <td />
                </tr>
                <tr>
                  <td>Members&apos; dues and advances</td>
                  <td className="text-sm text-slate-500">
                    From the{" "}
                    <Link className="link" href={`${base}/ledger`}>
                      member ledgers
                    </Link>{" "}
                    (opening dues)
                  </td>
                  <td className="num">{formatMoney(membersOpening.dues)}</td>
                  <td className="num">{formatMoney(membersOpening.advances)}</td>
                  <td />
                </tr>
                {openingItems.map((o) => {
                  const info = accountInfo(o.account, chart);
                  const asset = isDebitNature(info.type);
                  return (
                    <tr key={o.id}>
                      <td>{info.name}</td>
                      <td className="text-sm text-slate-500">
                        {[o.note, o.head ? `turns around: ${accountInfo(o.head, chart).name}` : ""]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </td>
                      <td className="num">{asset ? formatMoney(o.amount) : ""}</td>
                      <td className="num">{asset ? "" : formatMoney(o.amount)}</td>
                      <td className="w-px whitespace-nowrap">
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon btn-sm"
                              aria-label={`Edit ${info.name}`}
                              onClick={() => {
                                setError("");
                                setOpeningForm({
                                  id: o.id,
                                  account: o.account,
                                  amount: String(o.amount),
                                  head: o.head || "",
                                  note: o.note || "",
                                });
                              }}
                            >
                              <Icon name="edit" />
                            </button>
                            <button
                              type="button"
                              className="btn btn-danger-ghost btn-icon btn-sm"
                              aria-label={`Remove ${info.name}`}
                              onClick={() => removeOpening(o.id)}
                            >
                              <Icon name="trash" />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
                <tr className="bg-slate-50">
                  <td className="font-semibold">Income &amp; expenditure account</td>
                  <td className="text-sm text-slate-500">
                    {generalFund >= 0 ? "Accumulated surplus" : "Accumulated deficit"} – the difference
                  </td>
                  <td className="num">{generalFund < 0 ? formatMoney(-generalFund) : ""}</td>
                  <td className="num">{generalFund >= 0 ? formatMoney(generalFund) : ""}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
          <p className="px-4 py-3 text-xs text-slate-500 sm:px-5">
            Check the Income &amp; expenditure figure against last year&apos;s balance sheet. If it differs, an opening
            balance is missing or wrong.
          </p>
        </Section>

        {/* Funds */}
        <Section
          title="Funds"
          description="Money set aside for a purpose: sinking fund, repairs fund, reserve fund … A charge to members, an income head or an adjustment can add to a fund."
          actions={
            canEditSociety && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setError("");
                  setAccountForm({ kind: "fund", name: "", side: "liability" });
                }}
              >
                <Icon name="plus" /> Add fund
              </button>
            )
          }
        >
          <div className="space-y-3">
            {Object.entries(chart.funds || {}).length === 0 ? (
              <p className="text-sm text-slate-500">No funds yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {Object.entries(chart.funds || {}).map(([id, f]) => (
                  <li key={id} className="flex items-center gap-3 px-3 py-2">
                    <span className="flex-1 font-medium text-slate-900">{f.name}</span>
                    {canEditSociety && (
                      <>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          aria-label={`Rename ${f.name}`}
                          onClick={() => setAccountForm({ kind: "fund", id, name: f.name, side: "liability" })}
                        >
                          <Icon name="edit" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger-ghost btn-icon btn-sm"
                          aria-label={`Remove ${f.name}`}
                          onClick={() => removeAccount("fund", id)}
                        >
                          <Icon name="trash" />
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canEditSociety && (
              <div className="flex flex-wrap gap-2">
                {STANDARD_FUNDS.filter(
                  (s) => !Object.values(chart.funds || {}).some((f) => f.name.toLowerCase() === s.name.toLowerCase()),
                ).map((s) => (
                  <button
                    key={s.name}
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => saveAccount(undefined, s)}
                  >
                    <Icon name="plus" /> {s.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </Section>

        {/* Where heads go */}
        {headTable(
          "demand",
          "Charges to members",
          "Each demand head is income of the year, unless it builds up a fund (e.g. sinking fund contribution).",
        )}
        {headTable(
          "income",
          "Income heads",
          "Receipts under these heads. Member dues heads always reduce the member's dues.",
        )}
        {headTable(
          "expense",
          "Expense heads",
          "Payments under these heads. Choose a balance-sheet item for money that isn't spent: deposits paid, fixed deposits made, equipment bought, TDS paid.",
        )}

        {/* Other accounts */}
        <Section
          title="Other balance-sheet items"
          description="Anything else the society owns or owes, e.g. a loan, the lift (as an asset), a security deposit taken from a contractor."
          actions={
            canEditSociety && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setError("");
                  setAccountForm({ kind: "custom", name: "", side: "asset" });
                }}
              >
                <Icon name="plus" /> Add item
              </button>
            )
          }
        >
          {Object.entries(chart.custom || {}).length === 0 ? (
            <p className="text-sm text-slate-500">
              None. The standard items (fixed assets, investments, deposits, outstanding expenses, TDS …) are always
              available.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {Object.entries(chart.custom || {}).map(([id, c]) => (
                <li key={id} className="flex items-center gap-3 px-3 py-2">
                  <span className="flex-1 font-medium text-slate-900">{c.name}</span>
                  <Badge tone="slate">{c.side === "asset" ? "Asset" : "Liability"}</Badge>
                  {canEditSociety && (
                    <>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        aria-label={`Rename ${c.name}`}
                        onClick={() => setAccountForm({ kind: "custom", id, name: c.name, side: c.side })}
                      >
                        <Icon name="edit" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-ghost btn-icon btn-sm"
                        aria-label={`Remove ${c.name}`}
                        onClick={() => removeAccount("custom", id)}
                      >
                        <Icon name="trash" />
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      {/* Fund / account name */}
      <Modal
        isOpen={accountForm !== null}
        onClose={() => setAccountForm(null)}
        title={
          accountForm?.id
            ? "Rename"
            : accountForm?.kind === "fund"
              ? "Add fund"
              : "Add balance-sheet item"
        }
      >
        {accountForm && (
          <form onSubmit={saveAccount} className="space-y-4">
            <Field label="Name" htmlFor="acc-name" required>
              <input
                id="acc-name"
                className="input"
                value={accountForm.name}
                autoFocus
                onChange={(e) => setAccountForm({ ...accountForm, name: e.target.value })}
                placeholder={accountForm.kind === "fund" ? "e.g. Major repairs fund" : "e.g. Lift (at cost)"}
              />
            </Field>
            {accountForm.kind === "custom" && !accountForm.id && (
              <Field label="It is" htmlFor="acc-side">
                <select
                  id="acc-side"
                  className="input"
                  value={accountForm.side}
                  onChange={(e) => setAccountForm({ ...accountForm, side: e.target.value as "asset" | "liability" })}
                >
                  <option value="asset">Something the society owns or is owed (asset)</option>
                  <option value="liability">Something the society owes (liability)</option>
                </select>
              </Field>
            )}
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setAccountForm(null)}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Opening balance item */}
      <Modal
        isOpen={openingForm !== null}
        onClose={() => setOpeningForm(null)}
        title={openingForm?.id ? "Edit opening balance" : "Add opening balance"}
        description={`Balance on ${range ? formatDate(range.start) : "the first day"}, as in last year's balance sheet.`}
      >
        {openingForm && (
          <form onSubmit={saveOpening} className="space-y-4">
            <Field label="Account" htmlFor="ob-account" required>
              <select
                id="ob-account"
                className="input"
                value={openingForm.account}
                onChange={(e) => setOpeningForm({ ...openingForm, account: e.target.value })}
              >
                <option value="">Choose…</option>
                <optgroup label="Liabilities and funds">
                  {choices
                    .filter((c) => !isDebitNature(c.type))
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </optgroup>
                <optgroup label="Assets">
                  {choices
                    .filter((c) => isDebitNature(c.type) && c.id !== "contra")
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </optgroup>
              </select>
            </Field>
            <Field label="Amount (₹)" htmlFor="ob-amount" required>
              <input
                id="ob-amount"
                className="input"
                type="number"
                step="0.01"
                inputMode="decimal"
                value={openingForm.amount}
                onChange={(e) => setOpeningForm({ ...openingForm, amount: e.target.value })}
              />
            </Field>
            {(ACCRUAL_ACCOUNTS as readonly string[]).includes(openingForm.account) && (
              <Field
                label="Which head is it for?"
                htmlFor="ob-head"
                hint="Optional. When this year's payment or receipt of it is entered, it then doesn't count again in this year's income or expenditure."
              >
                <select
                  id="ob-head"
                  className="input"
                  value={openingForm.head}
                  onChange={(e) => setOpeningForm({ ...openingForm, head: e.target.value })}
                >
                  <option value="">Not for one head</option>
                  {(openingForm.account === "payables" || openingForm.account === "prepaid"
                    ? heads.expense.map((h) => `exp:${h}`)
                    : heads.income.map((h) => `inc:${h}`)
                  ).map((h) => (
                    <option key={h} value={h}>
                      {h.slice(4)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Notes" htmlFor="ob-note">
              <input
                id="ob-note"
                className="input"
                value={openingForm.note}
                placeholder="e.g. MSEB deposit, FD no. 1234 at SBI"
                onChange={(e) => setOpeningForm({ ...openingForm, note: e.target.value })}
              />
            </Field>
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setOpeningForm(null)}>
                Back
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

function describeTarget(kind: HeadKind, value: string, chart: ChartConfig) {
  if (value === "ie") return kind === "expense" ? "expenditure" : "income";
  return accountInfo(value, chart).name;
}
