"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert, Badge, EmptyState, Field, PageHeader, PageLoader, Section } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { loadSocietyRecords } from "@/lib/access";
import type { OpeningBalanceItem } from "@/lib/accounts";
import {
  type AssetLine,
  DEPRECIATION,
  DEPRECIATION_JOURNAL,
  USUAL_RATES,
  assetRegister,
  depreciationAt,
  depreciationByHand,
  depreciationJournal,
  depreciationSaved,
  purchasesInExpenses,
  rateCharged,
} from "@/lib/assets";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import { chartFor, useAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

const footerClass = "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end";
const round2 = (n: number) => Math.round(n * 100) / 100;
const amountOrDash = (n: number) => (Math.abs(n) > 0.004 ? formatMoney(n) : "—");

interface AssetForm {
  /** custom:<id> when changing an asset. */
  account?: string;
  name: string;
  /** A usual rate, "0" for none, or "other". */
  rateChoice: string;
  rate: string;
  opening: string;
}

interface BoughtForm {
  asset: AssetLine;
  amount: string;
  head: string;
  date: string;
}

export default function AssetsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { user } = useAuth();
  const { canEdit, ownerId } = useYearAccess();
  const accounts = useAccounts(data);
  const chart = chartFor(data);
  const range = getFinancialYearRange(data.year?.year);
  const fy = data.year?.year ? `FY ${data.year.year}` : "this year";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [assetForm, setAssetForm] = useState<AssetForm | null>(null);
  const [bought, setBought] = useState<BoughtForm | null>(null);
  /** Amounts typed over the worked-out depreciation (account → text). */
  const [typed, setTyped] = useState<Record<string, string>>({});

  const register = useMemo(() => (accounts ? assetRegister(accounts, chart) : []), [accounts, chart]);
  const journals = data.year?.journals;
  const byHand = useMemo(() => depreciationByHand(journals), [journals]);
  const saved = useMemo(() => depreciationSaved(journals), [journals]);
  const isSaved = !!journals?.[DEPRECIATION_JOURNAL];
  // Paid under an expense head that has an asset's name: bought, or a repair?
  const maybeBought = useMemo(() => (accounts ? purchasesInExpenses(accounts, chart) : []), [accounts, chart]);

  // What was paid under each expense head this year (to move a purchase out of the expenses).
  const paidUnder = useMemo(() => {
    const totals = new Map<string, number>();
    (accounts?.expenditure || []).forEach((l) => totals.set(l.key, l.amount));
    return totals;
  }, [accounts]);
  const expenseHeads = useMemo(
    () =>
      Array.from(paidUnder.entries())
        .filter(([key, amount]) => key !== DEPRECIATION && !key.startsWith("exp:Transfer to ") && amount > 0.004)
        .sort((a, b) => a[0].localeCompare(b[0])),
    [paidUnder],
  );

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error || !accounts || !range) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error || "This financial year's dates couldn't be read."}</Alert>
      </div>
    );
  }

  const firstDay = formatDate(range.start);
  const lastDay = formatDate(range.end - 86400000);
  const listed = register.filter((a) => a.account !== "fixedAssets");
  const lump = register.find((a) => a.account === "fixedAssets");
  const anyLess = register.some((a) => a.less > 0.004);
  const total = (pick: (a: AssetLine) => number) => round2(register.reduce((s, a) => s + pick(a), 0));

  /** What is still to be charged on an asset: its rate, less what an adjustment already charged. */
  const suggested = (a: AssetLine) => Math.max(round2(a.worked - (byHand.get(a.account) || 0)), 0);
  const amountOf = (a: AssetLine): number => {
    const text = typed[a.account];
    if (text !== undefined) return Math.max(round2(Number(text) || 0), 0);
    return isSaved ? saved.get(a.account) || 0 : suggested(a);
  };
  const chargeable = listed.filter((a) => a.rate > 0 || (saved.get(a.account) || 0) > 0);
  const toCharge = round2(chargeable.reduce((s, a) => s + amountOf(a), 0));
  const handTotal = round2(Array.from(byHand.values()).reduce((s, n) => s + n, 0));
  const changed = Object.keys(typed).length > 0;
  // Purchases or the rate changed after the depreciation was saved.
  const stale = isSaved && chargeable.filter((a) => Math.abs((saved.get(a.account) || 0) - suggested(a)) >= 1);

  // ---- an asset ------------------------------------------------------------------
  const openAsset = (a?: AssetLine) => {
    setError("");
    if (!a) {
      setAssetForm({ name: "", rateChoice: "10", rate: "", opening: "" });
      return;
    }
    const usual = a.rate === 0 || USUAL_RATES.some((r) => r.rate === a.rate);
    setAssetForm({
      account: a.account,
      name: a.name,
      rateChoice: usual ? String(a.rate) : "other",
      rate: usual ? "" : String(a.rate),
      opening: a.opening ? String(a.opening) : "",
    });
  };

  const saveAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assetForm) return;
    const name = assetForm.name.trim();
    const rate = assetForm.rateChoice === "other" ? Number(assetForm.rate) : Number(assetForm.rateChoice);
    const opening = round2(Number(assetForm.opening) || 0);
    if (!name) {
      setError("Enter the asset's name.");
      return;
    }
    if (!(rate >= 0 && rate <= 100)) {
      setError("Enter the depreciation rate as a percentage between 0 and 100.");
      return;
    }
    if (opening < 0) {
      setError("The value can't be less than zero.");
      return;
    }
    const others = Object.entries(data.chart.custom || {}).filter(([id]) => `custom:${id}` !== assetForm.account);
    if (others.some(([, c]) => c.name.trim().toLowerCase() === name.toLowerCase())) {
      setError(`There is already an item called ${name}.`);
      return;
    }
    const id = assetForm.account ? assetForm.account.slice(7) : newKey(`societies/${societyId}/accounts/custom`);
    const account = `custom:${id}`;
    const existing = data.chart.custom?.[id];
    const record = {
      ...(existing || {}),
      name,
      side: "asset" as const,
      fixed: true,
      rate: rate || null,
      createdAt: existing?.createdAt || Date.now(),
    };
    const updates: Record<string, unknown> = { [`societies/${societyId}/accounts/custom/${id}`]: record };
    // The value on the first day is one of the year's opening balances.
    const before = Object.entries(data.year?.openingBalances || {}).filter(([, o]) => o.account === account);
    const had = round2(before.reduce((s, [, o]) => s + (Number(o.amount) || 0), 0));
    if (Math.abs(had - opening) > 0.004) {
      before.forEach(([itemId]) => (updates[`financialYears/${yearId}/openingBalances/${itemId}`] = null));
      if (opening > 0) {
        const item: OpeningBalanceItem = { account, amount: opening, head: null, note: "" };
        updates[`financialYears/${yearId}/openingBalances/${newKey(`financialYears/${yearId}/openingBalances`)}`] = item;
      }
    }
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: existing ? "update" : "create",
        entity: "accounts",
        entityId: id,
        summary: `${existing ? "Changed" : "Added"} asset ${name}: ${rate ? `${rate}% depreciation` : "no depreciation"}, ${formatMoney(opening)} on ${firstDay}`,
        before: existing ? { ...existing, opening: had } : null,
        after: { ...record, opening },
      });
      setAssetForm(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const removeAsset = async (a: AssetLine) => {
    const id = a.account.slice(7);
    const where: string[] = [];
    if (Object.values(data.chart.heads || {}).some((v) => v === a.account)) where.push("Income & expense heads");
    if (Object.values(journals || {}).some((j) => (j.lines || []).some((l) => l.account === a.account))) where.push("an adjustment");
    if (Math.abs(a.closing) > 0.004 || Math.abs(a.opening) > 0.004) where.push("this year's balance sheet");
    if (!where.length && ownerId) {
      // Another year's books may still carry it: there it would turn into "Account (removed)".
      try {
        const years = await loadSocietyRecords<{
          year?: string;
          openingBalances?: Record<string, { account?: string }> | null;
          journals?: Record<string, { lines?: Array<{ account?: string }> }> | null;
        }>("financialYears", societyId, ownerId);
        years
          .filter(
            (y) =>
              y.id !== yearId &&
              (Object.values(y.openingBalances || {}).some((o) => o?.account === a.account) ||
                Object.values(y.journals || {}).some((j) => (j?.lines || []).some((l) => l?.account === a.account))),
          )
          .forEach((y) => where.push(`the books of FY ${y.year || "another year"}`));
      } catch (err) {
        alert(saveErrorMessage(err));
        return;
      }
    }
    if (where.length) {
      alert(`${a.name} is used in ${where.join(", ")}. An asset that was sold or scrapped stays in the list at nil value.`);
      return;
    }
    if (!window.confirm(`Remove ${a.name} from the list of assets?`)) return;
    try {
      await saveChanges(
        { [`societies/${societyId}/accounts/custom/${id}`]: null },
        {
          societyId,
          yearId,
          action: "delete",
          entity: "accounts",
          entityId: id,
          summary: `Removed asset ${a.name}`,
          before: data.chart.custom?.[id] || null,
        },
      );
      data.reload();
    } catch (err) {
      alert(saveErrorMessage(err));
    }
  };

  // ---- bought during the year -------------------------------------------------------
  const saveBought = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bought || !user) return;
    const amount = round2(Number(bought.amount) || 0);
    const date = parseDDMMYYYY(bought.date);
    const paid = paidUnder.get(bought.head) || 0;
    if (!(amount > 0) || !bought.head) {
      setError("Enter the amount and choose the head it was paid under.");
      return;
    }
    if (date === null || date < range.start || date >= range.end) {
      setError(`Enter a date within ${fy}.`);
      return;
    }
    if (amount > paid + 0.004) {
      setError(
        `Only ${formatMoney(paid)} is recorded under ${bought.head.slice(4)} this year. Record the payment in Money in & out first.`,
      );
      return;
    }
    const id = newKey(`financialYears/${yearId}/journals`);
    const record = {
      date,
      narration: `${bought.asset.name} bought – moved out of ${bought.head.slice(4)}`,
      preset: "asset-bought",
      reverseNextYear: false,
      lines: [
        { account: bought.asset.account, debit: amount, credit: 0 },
        { account: bought.head, debit: 0, credit: amount },
      ],
      createdAt: Date.now(),
      byEmail: user.email || "",
    };
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`financialYears/${yearId}/journals/${id}`]: record },
        {
          societyId,
          yearId,
          action: "create",
          entity: "journal",
          entityId: id,
          summary: `Adjustment ${formatMoney(amount)} – ${record.narration}`,
          before: null,
          after: record,
        },
      );
      setBought(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // ---- depreciation -------------------------------------------------------------------
  const saveDepreciation = async (remove = false) => {
    if (!user) return;
    const before = journals?.[DEPRECIATION_JOURNAL] || null;
    if (remove && !window.confirm(`Take ${fy}'s depreciation out of the accounts?`)) return;
    const journal = remove
      ? null
      : depreciationJournal(
          chargeable.map((a) => ({ account: a.account, name: a.name, rate: a.rate, amount: amountOf(a) })),
          range.end - 86400000,
          fy,
        );
    if (!remove && !journal) {
      setError("There is nothing to charge: every amount is nil.");
      return;
    }
    const record = journal ? { ...journal, createdAt: before?.createdAt || Date.now(), byEmail: user.email || "" } : null;
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`financialYears/${yearId}/journals/${DEPRECIATION_JOURNAL}`]: record },
        {
          societyId,
          yearId,
          action: record ? (before ? "update" : "create") : "delete",
          entity: "journal",
          entityId: DEPRECIATION_JOURNAL,
          summary: record ? `Depreciation for ${fy}: ${formatMoney(toCharge)}` : `Removed the depreciation for ${fy}`,
          before,
          after: record,
        },
      );
      setTyped({});
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <PageHeader
        title="Assets & depreciation"
        description="What the society owns for years (pump, furniture, CCTV, shed …) and the wear and tear charged on each every year. From here the figures go to the Balance Sheet and the Income & Expenditure account."
        actions={
          <>
            <Link href={`${base}/accounts?view=bs`} className="btn btn-secondary">
              <Icon name="chart" /> Balance sheet
            </Link>
            {canEdit && (
              <button type="button" className="btn btn-primary" onClick={() => openAsset()}>
                <Icon name="plus" /> Add asset
              </button>
            )}
          </>
        }
      />
      <div className="space-y-6">
        {error && !assetForm && !bought && <Alert tone="danger">{error}</Alert>}
        {!!data.year?.lock && (
          <Alert tone="info" title="This year is locked">
            Its assets and depreciation can be seen but not changed.
          </Alert>
        )}

        {maybeBought.length > 0 && (
          <Alert
            tone="info"
            title="Was an asset bought this year?"
            action={
              canEdit && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    const first = maybeBought[0];
                    const asset = register.find((a) => a.account === first.account);
                    if (!asset) return;
                    setError("");
                    setBought({ asset, amount: String(first.amount), head: first.key, date: lastDay });
                  }}
                >
                  <Icon name="plus" /> Bought this year
                </button>
              )
            }
          >
            {maybeBought.map((p) => `${formatMoney(p.amount)} under “${p.head}”`).join(", ")}{" "}
            {maybeBought.length === 1 ? "is" : "are"} in this year&apos;s expenses. If the money bought something new (not a
            repair), choose “Bought this year” on the asset&apos;s line: the cost then goes to the balance sheet, and only its
            depreciation is an expense. A repair stays where it is.
          </Alert>
        )}

        <Section
          title={`Fixed assets – ${fy}`}
          description={`Each asset's value in the last balance sheet, what was bought since, and the depreciation of the year${accounts.yearOver ? "" : ` (as on ${formatDate(accounts.asOf)})`}.`}
          flush
        >
          {register.length === 0 ? (
            <EmptyState
              icon="building"
              title="No assets listed yet"
              description="Add each asset with its value in last year's balance sheet and its depreciation rate. An asset bought this year starts at nil: add it, then choose “Bought this year”."
              action={
                canEdit && (
                  <button type="button" className="btn btn-primary" onClick={() => openAsset()}>
                    <Icon name="plus" /> Add asset
                  </button>
                )
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th className="num">Rate</th>
                    <th className="num">On {firstDay}</th>
                    <th className="num">Bought this year</th>
                    {anyLess && <th className="num">Sold or written off</th>}
                    <th className="num">Depreciation</th>
                    <th className="num">On {formatDate(accounts.asOf)}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {register.map((a) => (
                    <tr key={a.account}>
                      <td>
                        <Link className="link font-medium" href={`${base}/accounts?view=ledger&account=${encodeURIComponent(a.account)}`}>
                          {a.name}
                        </Link>
                        {a.account === "fixedAssets" && (
                          <p className="text-xs text-slate-500">One figure for several assets, from the opening balances.</p>
                        )}
                      </td>
                      <td className="num whitespace-nowrap">{a.rate ? `${a.rate}%` : "—"}</td>
                      <td className="num">{amountOrDash(a.opening)}</td>
                      <td className="num">{amountOrDash(a.added)}</td>
                      {anyLess && <td className="num">{amountOrDash(a.less)}</td>}
                      <td className="num">
                        {amountOrDash(a.depreciation)}
                        {a.depreciation > 0 && a.rate > 0 && !rateCharged(a) && (
                          <p className="text-xs font-normal text-slate-500">the rate comes to {formatMoney(a.worked)}</p>
                        )}
                      </td>
                      <td className="num font-semibold">{formatMoney(a.closing)}</td>
                      <td className="w-px whitespace-nowrap">
                        {canEdit && a.account !== "fixedAssets" && (
                          <>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => {
                                setError("");
                                // The head of the same name, when there is one; otherwise it is to be chosen.
                                const same = expenseHeads.find(([key]) => key.slice(4).trim().toLowerCase() === a.name.trim().toLowerCase());
                                setBought({ asset: a, amount: "", head: same?.[0] || "", date: lastDay });
                              }}
                            >
                              <Icon name="plus" /> Bought this year
                            </button>
                            <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`Change ${a.name}`} onClick={() => openAsset(a)}>
                              <Icon name="edit" />
                            </button>
                            {/* Only an asset with nothing in it can go; one sold or scrapped stays at nil. */}
                            {[a.opening, a.added, a.closing].every((n) => Math.abs(n) < 0.005) && (
                              <button
                                type="button"
                                className="btn btn-danger-ghost btn-icon btn-sm"
                                aria-label={`Remove ${a.name}`}
                                onClick={() => removeAsset(a)}
                              >
                                <Icon name="trash" />
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>Total</td>
                    <td />
                    <td className="num">{formatMoney(total((a) => a.opening))}</td>
                    <td className="num">{amountOrDash(total((a) => a.added))}</td>
                    {anyLess && <td className="num">{amountOrDash(total((a) => a.less))}</td>}
                    <td className="num">{amountOrDash(total((a) => a.depreciation))}</td>
                    <td className="num">{formatMoney(total((a) => a.closing))}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
          {lump && listed.length === 0 && (
            <p className="border-t border-slate-100 px-4 py-3 text-sm text-slate-600 sm:px-5">
              To have the depreciation worked out, add the assets one by one with their own values, and take the single
              figure out of the{" "}
              <Link className="link" href={`${base}/last-year`}>
                balance sheet in Last year&apos;s figures
              </Link>
              .
            </p>
          )}
        </Section>

        {chargeable.length > 0 && (
          <Section
            title={`Depreciation for ${fy}`}
            description="Each asset's rate on its value in the last balance sheet plus what was bought in the year, to the rupee. If the auditor gives another figure, type it over."
            flush
          >
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th className="num">Value it is worked on</th>
                    <th className="num">Rate</th>
                    <th className="num">As per the rate</th>
                    <th className="num">Depreciation to charge (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {chargeable.map((a) => {
                    const hand = byHand.get(a.account) || 0;
                    return (
                      <tr key={a.account}>
                        <td className="font-medium text-slate-900">
                          {a.name}
                          {hand > 0 && (
                            <p className="text-xs font-normal text-slate-500">
                              {formatMoney(hand)} already charged in Adjustments
                            </p>
                          )}
                        </td>
                        <td className="num">{formatMoney(round2(a.opening + a.added - a.less))}</td>
                        <td className="num whitespace-nowrap">{a.rate ? `${a.rate}%` : "—"}</td>
                        <td className="num">{formatMoney(depreciationAt(a.rate, a))}</td>
                        <td className="num">
                          <input
                            className="input ml-auto w-32 text-right"
                            type="number"
                            min="0"
                            step="1"
                            inputMode="decimal"
                            aria-label={`Depreciation on ${a.name}`}
                            disabled={!canEdit || busy}
                            value={typed[a.account] ?? String(amountOf(a))}
                            onChange={(e) => setTyped({ ...typed, [a.account]: e.target.value })}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={4}>Depreciation for the year</td>
                    <td className="num">{formatMoney(round2(toCharge + handTotal))}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <div className="flex flex-col gap-3 border-t border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <p className="text-sm text-slate-600">
                {isSaved ? (
                  <>
                    <Badge tone="green">In the accounts</Badge> {formatMoney(total((a) => a.depreciation))} is charged for{" "}
                    {fy}, dated {lastDay}.
                  </>
                ) : handTotal > 0 && toCharge < 0.005 ? (
                  <>
                    <Badge tone="green">In the accounts</Badge> Charged through Adjustments.
                  </>
                ) : (
                  <>
                    <Badge tone="amber">Not charged yet</Badge> Nothing reaches the accounts until you save.
                    {!accounts.yearOver && " It is usually done after 31 March, when all of the year's purchases are known."}
                  </>
                )}
              </p>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  {isSaved && (
                    <button type="button" className="btn btn-danger-ghost" disabled={busy} onClick={() => saveDepreciation(true)}>
                      Remove
                    </button>
                  )}
                  {(!isSaved || changed) && (
                    <button type="button" className="btn btn-primary" disabled={busy || toCharge < 0.005} onClick={() => saveDepreciation()}>
                      <Icon name="check" /> {busy ? "Saving…" : isSaved ? "Save the changes" : `Charge ${formatMoney(toCharge)} to ${fy}`}
                    </button>
                  )}
                </div>
              )}
            </div>
            {stale && stale.length > 0 && !changed && (
              <div className="px-4 pb-4 sm:px-5">
                <Alert
                  tone="warning"
                  title="The saved depreciation differs from the rate"
                  action={
                    canEdit && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setTyped(Object.fromEntries(chargeable.map((a) => [a.account, String(suggested(a))])))}
                      >
                        Use the rates
                      </button>
                    )
                  }
                >
                  {stale.map((a) => `${a.name}: saved ${formatMoney(saved.get(a.account) || 0)}, the rate comes to ${formatMoney(suggested(a))}`).join("; ")}.
                  Fine if these are the auditor&apos;s figures; otherwise something was bought or changed after saving.
                </Alert>
              </div>
            )}
          </Section>
        )}

        <Section title="How it works">
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-slate-600">
            <li>
              <span className="font-medium text-slate-900">Written-down value:</span> every year the rate is applied to what
              the asset stood at in the last balance sheet plus what was bought during the year. No rate is laid down by
              law; use the ones your auditor uses and keep them the same every year.
            </li>
            <li>
              <span className="font-medium text-slate-900">Land and building</span> are usually kept at cost with no
              depreciation (rate 0%). The sinking fund provides for the building.
            </li>
            <li>
              <span className="font-medium text-slate-900">Bought this year:</span> record the payment in Money in &amp;
              out as usual, then choose “Bought this year” here. The cost moves out of the year&apos;s expenses and into the
              asset.
            </li>
            <li>
              <span className="font-medium text-slate-900">Sold or scrapped:</span> ask the auditor for the entry and add it
              in{" "}
              <Link className="link" href={`${base}/adjustments`}>
                Adjustments
              </Link>
              .
            </li>
          </ul>
        </Section>
      </div>

      {/* An asset */}
      <Modal
        isOpen={assetForm !== null}
        onClose={() => setAssetForm(null)}
        title={assetForm?.account ? "Change asset" : "Add asset"}
        description="One line of the balance sheet, e.g. Water pump, Furniture, CCTV, Parking shed."
      >
        {assetForm && (
          <form onSubmit={saveAsset} className="space-y-4">
            <Field label="Name" htmlFor="asset-name" required>
              <input
                id="asset-name"
                className="input"
                autoFocus
                value={assetForm.name}
                placeholder="e.g. Water pump"
                onChange={(e) => setAssetForm({ ...assetForm, name: e.target.value })}
              />
            </Field>
            <Field
              label="Depreciation rate (a year)"
              htmlFor="asset-rate"
              hint="As in the auditor's balance sheet (“Less: Dep @ 10%”)."
            >
              <select
                id="asset-rate"
                className="input"
                value={assetForm.rateChoice}
                onChange={(e) => setAssetForm({ ...assetForm, rateChoice: e.target.value })}
              >
                {USUAL_RATES.map((r) => (
                  <option key={r.rate} value={r.rate}>
                    {r.label}
                  </option>
                ))}
                <option value="0">No depreciation – land and building at cost</option>
                <option value="other">Another rate…</option>
              </select>
            </Field>
            {assetForm.rateChoice === "other" && (
              <Field label="Rate (%)" htmlFor="asset-rate-other" required>
                <input
                  id="asset-rate-other"
                  className="input"
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  inputMode="decimal"
                  value={assetForm.rate}
                  onChange={(e) => setAssetForm({ ...assetForm, rate: e.target.value })}
                />
              </Field>
            )}
            <Field
              label={`Value on ${firstDay} (₹)`}
              htmlFor="asset-opening"
              hint="The asset's figure in last year's balance sheet, after depreciation. Leave empty for an asset bought this year."
            >
              <input
                id="asset-opening"
                className="input"
                type="number"
                min="0"
                step="0.01"
                inputMode="decimal"
                value={assetForm.opening}
                onChange={(e) => setAssetForm({ ...assetForm, opening: e.target.value })}
              />
            </Field>
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setAssetForm(null)}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Bought during the year */}
      <Modal
        isOpen={bought !== null}
        onClose={() => setBought(null)}
        title={bought ? `${bought.asset.name}: bought this year` : "Bought this year"}
        description="Moves the cost out of the year's expenses and adds it to the asset. The payment itself stays as recorded."
      >
        {bought &&
          (expenseHeads.length === 0 ? (
            <div className="space-y-4">
              <Alert tone="info">
                No payment is recorded this year. Record what was paid for the asset in Money in &amp; out first, under any
                expense head.
              </Alert>
              <div className={footerClass}>
                <button type="button" className="btn btn-secondary" onClick={() => setBought(null)}>
                  Back
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={saveBought} className="space-y-4">
              <Field label="The payment was recorded under" htmlFor="bought-head" required>
                <select
                  id="bought-head"
                  className="input"
                  value={bought.head}
                  onChange={(e) => setBought({ ...bought, head: e.target.value })}
                  required
                >
                  <option value="">Choose the head…</option>
                  {expenseHeads.map(([key, amount]) => (
                    <option key={key} value={key}>
                      {key.slice(4)} – {formatMoney(amount)} this year
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Cost of the asset (₹)" htmlFor="bought-amount" required>
                <input
                  id="bought-amount"
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  autoFocus
                  value={bought.amount}
                  onChange={(e) => setBought({ ...bought, amount: e.target.value })}
                />
              </Field>
              <Field label="Date" hint="Within the year; the last day is fine.">
                <DatePicker value={bought.date} onChange={(date) => setBought({ ...bought, date })} required />
              </Field>
              {error && <Alert tone="danger">{error}</Alert>}
              <div className={footerClass}>
                <button type="button" className="btn btn-secondary" onClick={() => setBought(null)}>
                  Back
                </button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? "Saving…" : "Save"}
                </button>
              </div>
            </form>
          ))}
      </Modal>
    </div>
  );
}
