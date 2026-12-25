"use client";

import { useMemo, useState } from "react";
import { get, ref } from "firebase/database";
import Link from "next/link";
import { useParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { AssetNameInput } from "@/components/AssetNameInput";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert, Badge, EmptyState, Field, PageHeader, PageLoader, Section } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { db } from "@/lib/firebase";
import { loadSocietyRecords } from "@/lib/access";
import { type YearUse, hasFigures, headsOfYear } from "@/lib/accountUse";
import { type OpeningBalanceItem, accountInfo } from "@/lib/accounts";
import { hasLand, isLandOrBuilding, neverWearsOut } from "@/lib/assetNames";
import {
  type AssetLine,
  DEPRECIATION,
  DEPRECIATION_JOURNAL,
  assetRegister,
  costAtEnd,
  costsOf,
  depreciationAt,
  depreciationByHand,
  depreciationJournal,
  depreciationSaved,
  maybeAssets,
  notAssets,
  proposedRate,
  purchasesInExpenses,
  ratesOf,
  saleJournal,
  usualRateFor,
  usualRates,
} from "@/lib/assets";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { countedIncomeHeads, getFinancialYearRange } from "@/lib/memberDues";
import { FD_INTEREST_HEADS } from "@/lib/transactionHeads";
import { chartFor, useAccounts, usePreviousAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

const footerClass = "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end";
const round2 = (n: number) => Math.round(n * 100) / 100;
const amountOrDash = (n: number) => (Math.abs(n) > 0.004 ? formatMoney(n) : "—");

/** The one figure older books have for all their assets. */
const LUMP = "fixedAssets";

interface AssetForm {
  /** custom:<id>, or "fixedAssets", when changing an asset. */
  account?: string;
  name: string;
  /** A usual rate, "0" for none, or "other". */
  rateChoice: string;
  rate: string;
  opening: string;
  /** What was paid for it in all, up to the first day; "": not known. */
  cost: string;
  /** The rate was chosen, not proposed. */
  ownRate?: boolean;
}

interface BoughtForm {
  /** The asset it adds to; "": a new one, by this name and rate. */
  account: string;
  name: string;
  rate: string;
  amount: string;
  head: string;
  date: string;
  ownRate?: boolean;
}

interface SoldForm {
  asset: AssetLine;
  /** "": not chosen yet. */
  what: "" | "all" | "part";
  /** A part: what the books have for it. */
  value: string;
  /** The income head its money was entered under; "none": nothing was received; "": not chosen yet. */
  head: string;
  received: string;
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
  const [sold, setSold] = useState<SoldForm | null>(null);
  /** Something was typed in the open form. */
  const [touched, setTouched] = useState(false);
  /** Amounts typed over the worked-out depreciation, and rates typed over the year's (account → text). */
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [typedRates, setTypedRates] = useState<Record<string, string>>({});

  const rates = useMemo(() => ratesOf(chart, data.year, data.previousYear), [chart, data.year, data.previousYear]);
  // Last year's rate, where this year's is another: a change should be meant.
  const lastRate = (account: string) => {
    const rate = data.previousYear?.depreciationRates?.[account];
    return rate === undefined ? null : Number(rate) || 0;
  };
  const register = useMemo(() => (accounts ? assetRegister(accounts, chart, rates) : []), [accounts, chart, rates]);
  const previousAccounts = usePreviousAccounts(data);
  const costs = useMemo(
    () => (accounts ? costsOf(accounts, register.map((a) => a.account), data.year, data.previousYear, previousAccounts) : null),
    [accounts, register, data.year, data.previousYear, previousAccounts],
  );
  const journals = data.year?.journals;
  const byHand = useMemo(() => depreciationByHand(journals), [journals]);
  const saved = useMemo(() => depreciationSaved(journals), [journals]);
  const isSaved = !!journals?.[DEPRECIATION_JOURNAL];
  // Paid under an expense head that has an asset's name: bought, or a repair?
  const maybeBought = useMemo(() => (accounts ? purchasesInExpenses(accounts, chart) : []), [accounts, chart]);
  // Other things the books have that may wear out, and money that was listed as an asset.
  const others = useMemo(() => (accounts ? maybeAssets(accounts, chart) : { items: [], payments: [] }), [accounts, chart]);
  const leftOut = useMemo(() => (accounts ? notAssets(accounts, data.chart) : []), [accounts, data.chart]);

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

  // Money received that may be for an asset sold: not from members, and no interest.
  const receivedUnder = useMemo(() => {
    const dues = countedIncomeHeads(data.demands);
    const charged = data.demands.map((h) => h.name);
    return (accounts?.income || []).filter(
      (l) =>
        l.key.startsWith("inc:") &&
        l.amount > 0.004 &&
        ![...dues, ...charged, ...FD_INTEREST_HEADS, "Bank Interest"].includes(l.key.slice(4)),
    );
  }, [accounts, data.demands]);

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error || !accounts || !range) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error || "This financial year's dates couldn't be read."}</Alert>
      </div>
    );
  }

  /** The usual rates are those of the year. */
  const start = new Date(range.start).getFullYear();
  const rateChoices = usualRates(start);
  const firstDay = formatDate(range.start);
  const lastDay = formatDate(range.end - 86400000);
  const anyLess = register.some((a) => a.less > 0.004);
  const total = (pick: (a: AssetLine) => number) => round2(register.reduce((s, a) => s + pick(a), 0));

  const rateOf = (a: AssetLine): number => {
    const text = typedRates[a.account];
    return text === undefined ? a.rate : Math.min(Math.max(Number(text) || 0, 0), 100);
  };
  const handOf = (a: AssetLine) => byHand.get(a.account) || 0;
  /** What is still to be charged on an asset: its rate, less what an adjustment already charged. */
  const suggested = (a: AssetLine) => Math.max(round2(depreciationAt(rateOf(a), a) - handOf(a)), 0);
  const amountOf = (a: AssetLine): number => {
    const text = typed[a.account];
    if (text !== undefined) return Math.max(round2(Number(text) || 0), 0);
    return isSaved && typedRates[a.account] === undefined ? saved.get(a.account) || 0 : suggested(a);
  };
  const worthOf = (a: AssetLine) => round2(a.opening + a.added - a.less);
  const closingOf = (a: AssetLine) => round2(worthOf(a) - handOf(a) - amountOf(a));
  const toCharge = round2(register.reduce((s, a) => s + amountOf(a), 0));
  const handTotal = round2(register.reduce((s, a) => s + handOf(a), 0));
  const ratesChanged = register.some((a) => Math.abs(rateOf(a) - a.rate) > 0.0001);
  const changed = ratesChanged || register.some((a) => typed[a.account] !== undefined && Math.abs(amountOf(a) - (saved.get(a.account) || 0)) > 0.004);
  // Purchases or the rate changed after the depreciation was saved.
  const stale = isSaved && !changed ? register.filter((a) => Math.abs((saved.get(a.account) || 0) - suggested(a)) >= 1) : [];
  // The next year was started already, with other values.
  const next = data.nextYear;
  const nextDiffers =
    !!next &&
    accounts.yearOver &&
    register.some((a) => {
      const there = Object.values(next.openingBalances || {}).reduce((s, o) => (o.account === a.account ? s + (Number(o.amount) || 0) : s), 0);
      return Math.abs(there - a.closing) > 0.004;
    });

  // ---- an asset ------------------------------------------------------------------
  const openAsset = (a?: AssetLine) => {
    setError("");
    setTouched(false);
    if (!a) {
      setAssetForm({ name: "", rateChoice: "", rate: "", opening: "", cost: "" });
      return;
    }
    const usual = a.rate === 0 || rateChoices.some((r) => r.rate === a.rate);
    setAssetForm({
      account: a.account,
      name: a.name,
      rateChoice: usual ? String(a.rate) : "other",
      rate: usual ? "" : String(a.rate),
      opening: a.opening ? String(a.opening) : "",
      cost: costs?.[a.account] ? String(costs[a.account]) : "",
    });
  };

  const saveAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assetForm) return;
    const name = assetForm.name.trim();
    const lump = assetForm.account === LUMP;
    const rate = assetForm.rateChoice === "other" ? Number(assetForm.rate) : Number(assetForm.rateChoice || usualRateFor(name, start) || 0);
    const opening = round2(Number(assetForm.opening) || 0);
    if (!name) {
      setError("Enter the asset's name.");
      return;
    }
    if (!lump && neverWearsOut(name)) {
      setError(
        neverWearsOut(name) === "members"
          ? "Members' dues don't wear out, so they aren't an asset to depreciate. Enter what each member owed in “Last year's figures”."
          : `“${name}” is money, not a thing that wears out. Enter it in “Last year's figures”, under Assets.`,
      );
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
    const cost = opening > 0 ? round2(Number(assetForm.cost) || 0) : 0;
    if (cost < 0 || (cost > 0 && cost < opening - 0.004)) {
      setError("The original cost can't be less than the value: that is what is left of it.");
      return;
    }
    const names = Object.entries(data.chart.custom || {}).filter(([id]) => `custom:${id}` !== assetForm.account);
    if (!lump && names.some(([, c]) => c.name.trim().toLowerCase() === name.toLowerCase())) {
      setError(`There is already an item called ${name}.`);
      return;
    }
    const id = assetForm.account ? assetForm.account.slice(7) : newKey(`societies/${societyId}/accounts/custom`);
    const account = lump ? LUMP : `custom:${id}`;
    const existing = lump ? null : data.chart.custom?.[id];
    const updates: Record<string, unknown> = {};
    // Its rate belongs to this year (and those after it), so older years keep the one they used.
    if (assetForm.account && Math.abs((rates[account] || 0) - rate) > 0.0001) {
      updates[`financialYears/${yearId}/depreciationRates/${account}`] = rate;
    }
    if (!lump && (!existing || existing.name !== name || !existing.fixed)) {
      updates[`societies/${societyId}/accounts/custom/${id}`] = {
        ...(existing || {}),
        name,
        side: "asset" as const,
        fixed: true,
        rate: existing?.fixed ? existing.rate || null : rate || null,
        createdAt: existing?.createdAt || Date.now(),
      };
    }
    const costWas = costs?.[account] || 0;
    if (Math.abs(costWas - cost) > 0.004) updates[`financialYears/${yearId}/assetCosts/${account}`] = cost || null;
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
    if (!Object.keys(updates).length) {
      setAssetForm(null);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: assetForm.account ? "update" : "create",
        entity: "accounts",
        entityId: lump ? LUMP : id,
        summary: `${assetForm.account ? "Changed" : "Added"} asset ${name}: ${rate ? `${rate}% depreciation` : "no depreciation"}, ${formatMoney(opening)} on ${firstDay}${cost ? `, original cost ${formatMoney(cost)}` : ""}`,
        before: assetForm.account ? { name: existing?.name || name, rate: rates[account] || 0, opening: had, cost: costWas } : null,
        after: { name, rate, opening, cost },
      });
      setAssetForm(null);
      setTypedRates((all) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== account)));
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
        const years = await loadSocietyRecords<Omit<YearUse, "id">>("financialYears", societyId, ownerId);
        years.forEach((y) => {
          const heads = headsOfYear(a.account, y);
          if (heads.length) where.push(`Income & expense heads of FY ${y.year || "another year"} (${heads.join(", ")})`);
          else if (y.id !== yearId && hasFigures(a.account, y)) where.push(`the books of FY ${y.year || "another year"}`);
        });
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
    const name = bought.name.trim();
    const rate = Number(bought.rate) || 0;
    const known = register.find((a) => a.name.trim().toLowerCase() === name.toLowerCase());
    const updates: Record<string, unknown> = {};
    let account = bought.account || known?.account || "";
    if (!account) {
      if (!name || neverWearsOut(name)) {
        setError(name ? `“${name}” is money, not a thing that wears out.` : "Enter what was bought.");
        return;
      }
      if (!(rate >= 0 && rate <= 100)) {
        setError("Enter the depreciation rate as a percentage between 0 and 100.");
        return;
      }
      const assetId = newKey(`societies/${societyId}/accounts/custom`);
      account = `custom:${assetId}`;
      updates[`societies/${societyId}/accounts/custom/${assetId}`] = { name, side: "asset", fixed: true, rate: rate || null, createdAt: Date.now() };
    }
    const id = newKey(`financialYears/${yearId}/journals`);
    const record = {
      date,
      narration: `${name} bought – moved out of ${bought.head.slice(4)}`,
      preset: "asset-bought",
      reverseNextYear: false,
      lines: [
        { account, debit: amount, credit: 0 },
        { account: bought.head, debit: 0, credit: amount },
      ],
      createdAt: Date.now(),
      byEmail: user.email || "",
    };
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { ...updates, [`financialYears/${yearId}/journals/${id}`]: record },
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

  // ---- sold or scrapped ------------------------------------------------------------
  /** What the books have for an asset before the year's depreciation saved here. */
  const standsAt = (a: AssetLine) => round2(a.closing + (saved.get(a.account) || 0));
  const saleOf = (form: SoldForm) => {
    const value = form.what === "all" ? standsAt(form.asset) : round2(Number(form.value) || 0);
    const received = form.head && form.head !== "none" ? round2(Number(form.received) || 0) : 0;
    return { value, received, difference: round2(received - value) };
  };
  const openSold = (asset: AssetLine) => {
    setError("");
    setTouched(false);
    setSold({ asset, what: "", value: "", head: "", received: "", date: formatDate(Math.min(range.end - 86400000, Date.now())) });
  };
  const saveSold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sold || !user) return;
    const { asset } = sold;
    const { value, received } = saleOf(sold);
    const date = parseDDMMYYYY(sold.date);
    const entered = receivedUnder.find((l) => l.key === sold.head)?.amount || 0;
    const problem = !sold.what
      ? "Choose whether all of it is gone, or a part."
      : !(value > 0)
        ? "Enter what the books have for the part that is gone."
        : sold.what === "part" && value > asset.closing + 0.004
          ? `The books have ${formatMoney(asset.closing)} for ${asset.name}: a part can't be more than that.`
          : !sold.head
            ? "Choose where the money was entered, or that nothing was received."
            : sold.head !== "none" && !(received > 0)
              ? "Enter the money received."
              : received > entered + 0.004 && sold.head !== "none"
                ? `Only ${formatMoney(entered)} is entered under ${sold.head.slice(4)} this year.`
                : date === null || date < range.start || date >= range.end || date > Date.now()
                  ? `Enter the day it went, within ${fy} and not after today.`
                  : "";
    if (problem || date === null) {
      setError(problem);
      return;
    }
    // All of it is gone: no depreciation is charged for the year on what isn't there on its last day.
    const charged = sold.what === "all" ? saved.get(asset.account) || 0 : 0;
    const depreciation = journals?.[DEPRECIATION_JOURNAL];
    const rest = charged
      ? depreciationJournal(
          register
            .filter((a) => a.account !== asset.account && saved.get(a.account))
            .map((a) => ({ account: a.account, name: a.name, rate: a.rate, amount: saved.get(a.account) || 0 })),
          range.end - 86400000,
          fy,
        )
      : null;
    if (
      charged &&
      !window.confirm(`${formatMoney(charged)} of depreciation is saved on ${asset.name} for ${fy}. As all of it is gone, that is taken out. Go on?`)
    ) {
      return;
    }
    const id = newKey(`financialYears/${yearId}/journals`);
    const record = { ...saleJournal({ asset, value, received, head: sold.head, date }), createdAt: Date.now(), byEmail: user.email || "" };
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        {
          [`financialYears/${yearId}/journals/${id}`]: record,
          ...(charged && depreciation
            ? {
                [`financialYears/${yearId}/journals/${DEPRECIATION_JOURNAL}`]: rest
                  ? { ...rest, createdAt: depreciation.createdAt || Date.now(), byEmail: user.email || "" }
                  : null,
              }
            : {}),
        },
        {
          societyId,
          yearId,
          action: "create",
          entity: "journal",
          entityId: id,
          summary: `${record.narration}: ${formatMoney(value)} taken out of the assets${charged ? `, and its depreciation of ${formatMoney(charged)}` : ""}`,
          before: charged ? depreciation : null,
          after: record,
        },
      );
      setSold(null);
      setTyped(without(typed, asset.account));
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
    if (remove && !window.confirm(`Take ${fy}'s depreciation out of the accounts? The rates stay.`)) return;
    const wrongRate = register.find((a) => typedRates[a.account] !== undefined && !(Number(typedRates[a.account]) >= 0 && Number(typedRates[a.account]) <= 100));
    if (!remove && wrongRate) {
      setError(`${wrongRate.name}: enter the rate as a percentage between 0 and 100.`);
      return;
    }
    const tooMuch = register.find((a) => amountOf(a) > 0 && closingOf(a) < -0.004);
    if (!remove && tooMuch) {
      setError(`${tooMuch.name} is worth ${formatMoney(worthOf(tooMuch))}: its depreciation can't be more than that.`);
      return;
    }
    const journal = remove
      ? null
      : depreciationJournal(
          register.map((a) => ({ account: a.account, name: a.name, rate: rateOf(a), amount: amountOf(a) })),
          range.end - 86400000,
          fy,
        );
    const record = journal ? { ...journal, createdAt: before?.createdAt || Date.now(), byEmail: user.email || "" } : null;
    setBusy(true);
    setError("");
    try {
      // The depreciation is one voucher: what someone else saved since the page was opened would be undone.
      const text = (value: unknown) => JSON.stringify(value ?? null);
      const [charged, stored] = await Promise.all([`journals/${DEPRECIATION_JOURNAL}`, "depreciationRates"].map((at) => get(ref(db, `financialYears/${yearId}/${at}`))));
      if (text(charged.val()) !== text(before) || text(stored.val()) !== text(data.year?.depreciationRates)) {
        setError("The depreciation was changed on another computer after you opened this page. Reload the page, then enter yours again.");
        setBusy(false);
        return;
      }
      await saveChanges(
        {
          [`financialYears/${yearId}/journals/${DEPRECIATION_JOURNAL}`]: record,
          // The year keeps the rates it used; the next year starts with them.
          ...(remove ? {} : { [`financialYears/${yearId}/depreciationRates`]: Object.fromEntries(register.map((a) => [a.account, rateOf(a)])) }),
          // The next year works its own costs out from these.
          ...(remove || !costs ? {} : { [`financialYears/${yearId}/assetCosts`]: costs }),
        },
        {
          societyId,
          yearId,
          action: record ? (before ? "update" : "create") : before ? "delete" : "update",
          entity: "journal",
          entityId: DEPRECIATION_JOURNAL,
          summary: record
            ? `Depreciation for ${fy}: ${formatMoney(toCharge)}`
            : before
              ? `Removed the depreciation for ${fy}`
              : `Depreciation rates for ${fy}`,
          before: before ? { ...before, rates } : { rates },
          after: remove ? null : { ...record, rates: Object.fromEntries(register.map((a) => [a.name, rateOf(a)])) },
        },
      );
      setTyped({});
      setTypedRates({});
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  /** Listed here by mistake: it stays in the balance sheet, as another asset. */
  const moveOut = async (account: string, name: string) => {
    if ((journals?.[DEPRECIATION_JOURNAL]?.lines || []).some((l) => l.account === account) || byHand.has(account)) {
      setError(`Depreciation is charged on ${name} this year. Set it to 0 and save first.`);
      return;
    }
    if (!window.confirm(`Take ${name} out of this list? It stays in the balance sheet, under Other assets, with no depreciation.`)) return;
    const id = account.slice(7);
    const existing = data.chart.custom?.[id];
    if (!existing) return;
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`societies/${societyId}/accounts/custom/${id}`]: { ...existing, fixed: null } },
        {
          societyId,
          yearId,
          action: "update",
          entity: "accounts",
          entityId: id,
          summary: `${name} is no longer listed as a fixed asset`,
          before: existing,
          after: { ...existing, fixed: null },
        },
      );
      setAssetForm(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const openBought = (form: Partial<BoughtForm>) => {
    setError("");
    setTouched(false);
    setBought({ account: "", name: "", rate: "", amount: "", head: "", date: lastDay, ...form });
  };
  const without = (all: Record<string, string>, account: string) => Object.fromEntries(Object.entries(all).filter(([key]) => key !== account));
  const followRate = (account: string) => {
    setTyped((all) => without(all, account));
    // The rate as it is counts as typed: the amount then follows it, not what was saved.
    setTypedRates((all) => ({ ...all, [account]: all[account] ?? String(rates[account] || 0) }));
  };
  const nameHint = (a: AssetLine) =>
    a.account === LUMP
      ? "One figure for all the older assets. If the auditor uses different rates, list them one by one instead."
      : hasLand(a.name)
        ? rateOf(a) > 0
          ? "Land never wears out: a rate is meant for the building only. List the two separately."
          : "Land never wears out, so this is usually kept at cost."
        : "";
  const listedNames = Object.values(data.chart.custom || {}).map((c) => c.name);
  /** The rate for a new asset of this name, as the form keeps it. */
  const rateFor = (name: string): Pick<AssetForm, "rateChoice" | "rate"> => {
    const rate = proposedRate(name, start, register);
    if (rate === null) return { rateChoice: "", rate: "" };
    return rateChoices.some((r) => r.rate === rate) ? { rateChoice: String(rate), rate: "" } : { rateChoice: "other", rate: String(rate) };
  };
  const rateSelect = (id: string, name: string, choice: string, onChange: (choice: string) => void) => {
    const usual = isLandOrBuilding(name) ? 0 : usualRateFor(name, start);
    const value = choice || (usual === null ? "" : String(usual));
    return (
      <select id={id} className="input" required value={value} onChange={(e) => onChange(e.target.value)}>
        {!value && <option value="">Choose…</option>}
        {rateChoices.map((r) => (
          <option key={r.rate} value={r.rate}>
            {r.label}
          </option>
        ))}
        <option value="0">No depreciation – land, or a cost kept or carried forward</option>
        <option value="other">Another rate…</option>
      </select>
    );
  };

  return (
    <div className="page">
      <PageHeader
        title="Assets & depreciation"
        description={`Things the society owns and uses for years (pump, furniture, CCTV, shed …) and the wear and tear charged on each every year.${
          canEdit ? " Every rate and amount can be changed here." : ""
        } The value left on the last day, and the rate, go to the next year.`}
        actions={
          <>
            <Link href={`${base}/papers/property`} className="btn btn-secondary">
              <Icon name="file" /> Property register
            </Link>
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
        {error && !assetForm && !bought && !sold && <Alert tone="danger">{error}</Alert>}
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
                    const [first] = maybeBought;
                    openBought({ account: first.account, name: first.name, amount: String(first.amount), head: first.key });
                  }}
                >
                  <Icon name="plus" /> Bought this year
                </button>
              )
            }
          >
            {maybeBought.map((p) => `${formatMoney(p.amount)} under “${p.head}”`).join(", ")}{" "}
            {maybeBought.length === 1 ? "is" : "are"} in this year&apos;s expenses. If the money bought something new (not a
            repair), press “Bought” on the asset&apos;s line: the cost then goes to the balance sheet, and only its
            depreciation is an expense. A repair stays where it is.
          </Alert>
        )}

        <Section
          title={`Fixed assets – ${fy}`}
          description={
            register.length && canEdit
              ? "Type the rate and the depreciation follows, to the rupee; or type the auditor's own amount over it. Then press Save below."
              : `Each asset's value in the last balance sheet, what was bought since, and the depreciation of the year${accounts.yearOver ? "" : ` (as on ${formatDate(accounts.asOf)})`}.`
          }
          flush
        >
          {register.length === 0 ? (
            <EmptyState
              icon="building"
              title="No assets listed yet"
              description="Add each asset with its value in last year's balance sheet and its depreciation rate. An asset bought this year starts at nil: add it, then press “Bought” on its line."
              action={
                canEdit && (
                  <button type="button" className="btn btn-primary" onClick={() => openAsset()}>
                    <Icon name="plus" /> Add asset
                  </button>
                )
              }
            />
          ) : (
            <>
              <p className="hint px-4 py-3 sm:hidden">Slide the table sideways for the rate and the depreciation.</p>
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Asset</th>
                      <th className="num">On {firstDay}</th>
                      <th className="num">Bought this year</th>
                      {anyLess && <th className="num">Sold or written off</th>}
                      <th className="num">Rate (%)</th>
                      <th className="num">Depreciation (₹)</th>
                      <th className="num">On {lastDay}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {register.map((a) => {
                      const hint = nameHint(a);
                      const byRate = suggested(a);
                      const amount = amountOf(a);
                      return (
                        <tr key={a.account}>
                          <td className="min-w-44">
                            <Link className="link font-medium" href={`${base}/accounts?view=ledger&account=${encodeURIComponent(a.account)}`}>
                              {a.name}
                            </Link>
                            {hint && <p className="max-w-xs text-xs text-slate-500">{hint}</p>}
                            {!!costs?.[a.account] && costAtEnd(costs[a.account], a) > 0 && (
                              <p className="text-xs text-slate-500">
                                Original cost {formatMoney(costAtEnd(costs[a.account], a))}, depreciation so far{" "}
                                {formatMoney(Math.max(round2(costAtEnd(costs[a.account], a) - (canEdit ? closingOf(a) : a.closing)), 0))}
                              </p>
                            )}
                          </td>
                          <td className="num">{amountOrDash(a.opening)}</td>
                          <td className="num">
                            {a.added > 0.004 || !canEdit ? amountOrDash(a.added) : ""}
                            {canEdit && (
                              <button
                                type="button"
                                className="link block w-full text-right text-sm"
                                aria-label={`${a.name}: bought this year`}
                                onClick={() => {
                                  // The head of the same name, when there is one; otherwise it is to be chosen.
                                  const same = expenseHeads.find(([key]) => key.slice(4).trim().toLowerCase() === a.name.trim().toLowerCase());
                                  openBought({ account: a.account, name: a.name, head: same?.[0] || "" });
                                }}
                              >
                                + Bought
                              </button>
                            )}
                          </td>
                          {anyLess && <td className="num">{amountOrDash(a.less)}</td>}
                          <td className="num whitespace-nowrap">
                            {canEdit ? (
                              <input
                                className="input ml-auto w-20 text-right"
                                type="number"
                                min="0"
                                max="100"
                                step="0.01"
                                inputMode="decimal"
                                placeholder="0"
                                aria-label={`Depreciation rate of ${a.name}, % a year`}
                                disabled={busy}
                                value={typedRates[a.account] ?? (a.rate ? String(a.rate) : "")}
                                onChange={(e) => {
                                  setTypedRates({ ...typedRates, [a.account]: e.target.value });
                                  setTyped(without(typed, a.account));
                                }}
                              />
                            ) : a.rate ? (
                              `${a.rate}%`
                            ) : (
                              "—"
                            )}
                            {rateOf(a) === 0 && amount === 0 && worthOf(a) > 0.004 && <span className="hint block">No depreciation</span>}
                            {lastRate(a.account) !== null && lastRate(a.account) !== rateOf(a) && (
                              <span className="hint block">
                                Last year {lastRate(a.account)}%{" "}
                                {canEdit && (
                                  <button
                                    type="button"
                                    className="link"
                                    disabled={busy}
                                    aria-label={`${a.name}: use last year's rate`}
                                    onClick={() => {
                                      setTypedRates({ ...typedRates, [a.account]: String(lastRate(a.account)) });
                                      setTyped(without(typed, a.account));
                                    }}
                                  >
                                    Use it
                                  </button>
                                )}
                              </span>
                            )}
                          </td>
                          <td className="num">
                            {canEdit ? (
                              <input
                                className="input ml-auto w-28 text-right"
                                type="number"
                                min="0"
                                step="0.01"
                                inputMode="decimal"
                                placeholder="0"
                                aria-label={`Depreciation on ${a.name}`}
                                disabled={busy}
                                value={typed[a.account] ?? (amount ? String(amount) : "")}
                                onChange={(e) => setTyped({ ...typed, [a.account]: e.target.value })}
                              />
                            ) : (
                              amountOrDash(a.depreciation)
                            )}
                            {handOf(a) > 0 && (
                              <p className="text-xs font-normal text-slate-500">and {formatMoney(handOf(a))} in Adjustments</p>
                            )}
                            {rateOf(a) > 0 && Math.abs(amount - byRate) >= 1 && (
                              <p className="text-xs font-normal text-slate-500">
                                {rateOf(a)}% comes to {formatMoney(byRate)}
                                {canEdit && (
                                  <>
                                    {" "}
                                    <button type="button" className="link" onClick={() => followRate(a.account)}>
                                      Use it
                                    </button>
                                  </>
                                )}
                              </p>
                            )}
                          </td>
                          <td className="num font-semibold">{formatMoney(canEdit ? closingOf(a) : a.closing)}</td>
                          <td className="w-px whitespace-nowrap">
                            {canEdit && (
                              <>
                                <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`Change ${a.name}`} onClick={() => openAsset(a)}>
                                  <Icon name="edit" />
                                </button>
                                {a.closing > 0.004 && (
                                  <button type="button" className="btn btn-ghost btn-sm" aria-label={`${a.name}: sold or scrapped`} onClick={() => openSold(a)}>
                                    Sold
                                  </button>
                                )}
                                {/* Only an asset with nothing in it can go; one sold or scrapped stays at nil. */}
                                {a.account !== LUMP && [a.opening, a.added, a.closing].every((n) => Math.abs(n) < 0.005) && (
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
                      );
                    })}
                  </tbody>
                  <tfoot className="print:table-row-group">
                    <tr>
                      <td>Total</td>
                      <td className="num">{formatMoney(total((a) => a.opening))}</td>
                      <td className="num">{amountOrDash(total((a) => a.added))}</td>
                      {anyLess && <td className="num">{amountOrDash(total((a) => a.less))}</td>}
                      <td />
                      <td className="num">{amountOrDash(canEdit ? round2(toCharge + handTotal) : total((a) => a.depreciation))}</td>
                      <td className="num">{formatMoney(total((a) => (canEdit ? closingOf(a) : a.closing)))}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div className="flex flex-col gap-3 border-t border-slate-100 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                <p className="text-sm text-slate-600">
                  {changed ? (
                    <>
                      <Badge tone="amber">Not saved yet</Badge> The accounts still have the old figures. Press Save.
                    </>
                  ) : isSaved ? (
                    <>
                      <Badge tone="green">In the accounts</Badge> {formatMoney(total((a) => a.depreciation))} is charged for {fy},
                      dated {lastDay}.
                    </>
                  ) : handTotal > 0 && toCharge < 0.005 ? (
                    <>
                      <Badge tone="green">In the accounts</Badge> Charged through Adjustments.
                    </>
                  ) : toCharge < 0.005 ? (
                    "No depreciation yet. Type a rate, or an amount, on the asset's line."
                  ) : (
                    <>
                      <Badge tone="amber">Not charged yet</Badge> {formatMoney(toCharge)} is worked out, but reaches the accounts
                      only when you save.
                      {!accounts.yearOver && " It is usually done after 31 March, when all of the year's purchases are known."}
                    </>
                  )}
                </p>
                {canEdit && (
                  <div className="flex flex-wrap gap-2">
                    {isSaved && !changed && (
                      <button type="button" className="btn btn-danger-ghost" disabled={busy} onClick={() => saveDepreciation(true)}>
                        Remove
                      </button>
                    )}
                    {changed && (
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={busy}
                        onClick={() => {
                          setTyped({});
                          setTypedRates({});
                          setError("");
                        }}
                      >
                        Undo
                      </button>
                    )}
                    {(changed || (!isSaved && toCharge > 0.004)) && (
                      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => saveDepreciation()}>
                        <Icon name="check" />{" "}
                        {busy ? "Saving…" : toCharge > 0.004 && !isSaved ? `Save – charge ${formatMoney(toCharge)}` : "Save"}
                      </button>
                    )}
                  </div>
                )}
              </div>
              {stale.length > 0 && (
                <div className="px-4 pb-4 sm:px-5">
                  <Alert
                    tone="warning"
                    title="The saved depreciation differs from the rate"
                    action={
                      canEdit && (
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => setTypedRates(Object.fromEntries(stale.map((a) => [a.account, String(a.rate)])))}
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
              {nextDiffers && next && !changed && (
                <div className="px-4 pb-4 sm:px-5">
                  <Alert
                    tone="warning"
                    title={`FY ${next.year} starts with other values`}
                    action={
                      <Link href={`/society/${societyId}/year/${next.id}/last-year`} className="btn btn-secondary btn-sm">
                        Open FY {next.year}
                      </Link>
                    }
                  >
                    It was started before these figures were final. There, in “Last year&apos;s figures”, press “Bring forward”.
                  </Alert>
                </div>
              )}
            </>
          )}
        </Section>

        {leftOut.length > 0 && (
          <Alert
            tone="info"
            title={`${leftOut.map((i) => `“${i.name}”`).join(", ")} ${leftOut.length === 1 ? "isn't" : "aren't"} in this list any more`}
            action={
              <Link href={`${base}/last-year`} className="btn btn-secondary btn-sm">
                Last year&apos;s figures
              </Link>
            }
          >
            {leftOut.length === 1 ? "It was" : "They were"} added as a fixed asset, but money owed to the society or kept
            somewhere doesn&apos;t wear out. The balance sheet now shows {leftOut.length === 1 ? "it" : "them"} under Other assets.
            {leftOut.some((i) => i.kind === "members") &&
              " What members owe is best entered member by member in “Last year's figures”, so that each member's own account starts with it."}
          </Alert>
        )}

        {others.items.length + others.payments.length > 0 && (
          <Section
            title="Do these belong here too?"
            description="Found in the balance sheet and in this year's payments. Add one only if it is a thing that lasts for years and wears out."
            flush
          >
            <ul className="divide-y divide-slate-100">
              {others.items.map((i) => (
                <li key={i.account} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
                  <span className="flex-1 text-sm text-slate-600">
                    <span className="font-medium text-slate-900">{i.name}</span> – {formatMoney(i.amount)} in the balance sheet,
                    under Other assets
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm self-start"
                      onClick={() => {
                        setError("");
                        setAssetForm({
                          account: i.account,
                          name: i.name,
                          rateChoice: "",
                          rate: "",
                          cost: "",
                          opening: String(round2(accounts.balances.get(i.account)?.opening || 0) || ""),
                        });
                      }}
                    >
                      <Icon name="plus" /> Add to the list
                    </button>
                  )}
                </li>
              ))}
              {others.payments.map((p) => (
                <li key={p.key} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:px-5">
                  <span className="flex-1 text-sm text-slate-600">
                    <span className="font-medium text-slate-900">{p.head}</span> – {formatMoney(p.amount)} paid this year, now
                    counted as an expense. Was it something new, or a repair?
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm self-start"
                      onClick={() => openBought({ name: p.head, rate: String(usualRateFor(p.head, start) ?? ""), amount: String(p.amount), head: p.key })}
                    >
                      <Icon name="plus" /> It was bought
                    </button>
                  )}
                </li>
              ))}
            </ul>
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
              <span className="font-medium text-slate-900">Next year:</span> the value on {lastDay} becomes next year&apos;s
              opening value, and next year starts with the same rates. A rate changed there doesn&apos;t change this year.
            </li>
            <li>
              <span className="font-medium text-slate-900">Land and building:</span> land never wears out. A building may be
              depreciated (5% is usual), and many societies keep it at cost instead; follow last year&apos;s balance sheet. To
              depreciate the building, list it separately from the land.
            </li>
            <li>
              <span className="font-medium text-slate-900">Not in this list:</span> members&apos; dues, cash and bank, fixed
              deposits, shares, electricity and water deposits, amounts receivable. They are money, and stay at their full
              amount.
            </li>
            <li>
              <span className="font-medium text-slate-900">Big repairs, painting, waterproofing</span> are usually an
              expense of the year, or are met from the repairs fund. If your auditor carries a part of the cost forward, or a cost
              that doesn&apos;t wear out (a water meter, say), add it here and choose “No depreciation”: it stays at its amount until
              you take it off.
            </li>
            <li>
              <span className="font-medium text-slate-900">Bought this year:</span> record the payment in Money in &amp;
              out as usual, then press “Bought” on the asset&apos;s line. The cost moves out of the year&apos;s expenses and into the asset.
            </li>
            <li>
              <span className="font-medium text-slate-900">Sold or scrapped:</span> enter the money in Money in &amp; out (e.g.
              under “Scrap Sale”), then press “Sold” on the asset&apos;s line. Its value goes out of the balance sheet, and only
              the difference is the year&apos;s loss or profit. To undo it, delete the entry in{" "}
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
        title={assetForm?.account ? `Change ${assetForm.account === LUMP ? "the fixed assets" : "asset"}` : "Add asset"}
        description={
          assetForm?.account === LUMP
            ? "The one figure last year's balance sheet has for all the older assets."
            : "One line of the balance sheet. Choose its name, or write your own, with the depreciation charged on it every year."
        }
        unsaved={touched}
      >
        {assetForm && (
          <form onSubmit={saveAsset} onChange={() => setTouched(true)} className="space-y-4">
            {assetForm.account !== LUMP && (
              <Field label="Name" htmlFor="asset-name" required>
                {assetForm.account ? (
                  <input
                    id="asset-name"
                    className="input"
                    autoFocus
                    value={assetForm.name}
                    placeholder="e.g. Water pump"
                    onChange={(e) => setAssetForm({ ...assetForm, name: e.target.value })}
                  />
                ) : (
                  <AssetNameInput
                    id="asset-name"
                    autoFocus
                    value={assetForm.name}
                    taken={listedNames}
                    onChange={(name) => setAssetForm({ ...assetForm, name, ...(assetForm.ownRate ? {} : rateFor(name)) })}
                  />
                )}
              </Field>
            )}
            <Field
              label="Depreciation rate (a year)"
              htmlFor="asset-rate"
              hint={
                hasLand(assetForm.name)
                  ? "Land never wears out, and many societies keep land and building at cost. To depreciate the building, list it separately from the land."
                  : "As in the auditor's balance sheet (“Less: Dep @ 10%”)."
              }
            >
              {rateSelect("asset-rate", assetForm.name, assetForm.rateChoice, (rateChoice) =>
                setAssetForm({ ...assetForm, rateChoice, ownRate: true }),
              )}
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
              hint="The figure in last year's balance sheet, after depreciation. Leave empty for an asset bought this year."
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
            {Number(assetForm.opening) > 0 && (
              <Field
                label="Original cost (₹)"
                htmlFor="asset-cost"
                hint={
                  Number(assetForm.cost) >= Number(assetForm.opening)
                    ? `Depreciation so far: ${formatMoney(Number(assetForm.cost) - Number(assetForm.opening))}. Both are printed in the schedule of fixed assets.`
                    : `Only if you know it: all that was paid for it before ${firstDay}. The auditor's list then has the cost and the depreciation so far.`
                }
              >
                <input
                  id="asset-cost"
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={assetForm.cost}
                  onChange={(e) => setAssetForm({ ...assetForm, cost: e.target.value })}
                />
              </Field>
            )}
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              {assetForm.account?.startsWith("custom:") && data.chart.custom?.[assetForm.account.slice(7)]?.fixed && (
                <button
                  type="button"
                  className="btn btn-ghost sm:mr-auto"
                  disabled={busy}
                  onClick={() => moveOut(assetForm.account as string, accountInfo(assetForm.account as string, data.chart).name)}
                >
                  Doesn&apos;t wear out – take it out
                </button>
              )}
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

      {/* Sold or scrapped */}
      <Modal
        isOpen={sold !== null}
        onClose={() => setSold(null)}
        title={sold ? `${sold.asset.name}: sold or scrapped` : ""}
        description="Takes it out of the balance sheet. Only the difference between its value and the money received is a loss or a profit."
        unsaved={touched}
      >
        {sold && (
          <form onSubmit={saveSold} onChange={() => setTouched(true)} className="space-y-4">
            <Field label="What is gone?" htmlFor="sold-what" required>
              <select id="sold-what" className="input" value={sold.what} onChange={(e) => setSold({ ...sold, what: e.target.value as SoldForm["what"] })}>
                <option value="">Choose…</option>
                <option value="all">All of it – {formatMoney(standsAt(sold.asset))} in the books</option>
                <option value="part">A part of it</option>
              </select>
            </Field>
            {sold.what === "part" && (
              <Field
                label="Value of that part in the books (₹)"
                htmlFor="sold-value"
                required
                hint={`Its share of the ${formatMoney(sold.asset.closing)} the books have now, not what it was sold for.`}
              >
                <input
                  id="sold-value"
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={sold.value}
                  onChange={(e) => setSold({ ...sold, value: e.target.value })}
                />
              </Field>
            )}
            <Field
              label="The money received was entered under"
              htmlFor="sold-head"
              required
              hint={receivedUnder.length ? undefined : "No such money is entered this year. If some was received, enter it in Money in & out first, e.g. under “Scrap Sale”."}
            >
              <select id="sold-head" className="input" value={sold.head} onChange={(e) => setSold({ ...sold, head: e.target.value })}>
                <option value="">Choose…</option>
                <option value="none">Nothing was received</option>
                {receivedUnder.map((l) => (
                  <option key={l.key} value={l.key}>
                    {l.label} – {formatMoney(l.amount)} this year
                  </option>
                ))}
              </select>
            </Field>
            {sold.head && sold.head !== "none" && (
              <Field label="Money received for it (₹)" htmlFor="sold-received" required>
                <input
                  id="sold-received"
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={sold.received}
                  onChange={(e) => setSold({ ...sold, received: e.target.value })}
                />
              </Field>
            )}
            <Field label="Date" required>
              <DatePicker value={sold.date} onChange={(date) => setSold({ ...sold, date })} required />
            </Field>
            {sold.what && sold.head && saleOf(sold).value > 0 && (sold.head === "none" || saleOf(sold).received > 0) && (
              <Alert tone="success" title="This will be entered">
                {formatMoney(saleOf(sold).value)} goes out of the fixed assets.{" "}
                {saleOf(sold).difference < 0
                  ? `${formatMoney(-saleOf(sold).difference)} is a loss of this year.`
                  : saleOf(sold).difference > 0
                    ? `${formatMoney(saleOf(sold).difference)} is a profit of this year.`
                    : "There is no loss and no profit."}
                {saleOf(sold).received > 0 && ` The ${formatMoney(saleOf(sold).received)} no longer counts as income by itself.`}
                {sold.what === "all" && " No depreciation is charged on it this year."}
              </Alert>
            )}
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setSold(null)}>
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
        title={bought?.account ? `${bought.name}: bought this year` : "Bought this year"}
        description="Moves the cost out of the year's expenses and adds it to the asset. The payment itself stays as recorded."
        unsaved={touched}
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
            <form onSubmit={saveBought} onChange={() => setTouched(true)} className="space-y-4">
              {!bought.account && (
                <>
                  <Field label="What was bought" htmlFor="bought-name" required hint="The asset's name in the balance sheet.">
                    <AssetNameInput
                      id="bought-name"
                      value={bought.name}
                      taken={listedNames}
                      onChange={(name) =>
                        setBought({
                          ...bought,
                          name,
                          ...(bought.ownRate ? {} : { rate: String(proposedRate(name, start, register) ?? "") }),
                        })
                      }
                    />
                  </Field>
                  <Field label="Depreciation rate (% a year)" htmlFor="bought-rate" required hint="0 for a cost that is kept without depreciation.">
                    <input
                      id="bought-rate"
                      className="input"
                      type="number"
                      min="0"
                      max="100"
                      step="0.01"
                      inputMode="decimal"
                      required
                      value={bought.rate}
                      onChange={(e) => setBought({ ...bought, rate: e.target.value, ownRate: true })}
                    />
                  </Field>
                </>
              )}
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
