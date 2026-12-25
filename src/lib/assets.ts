/**
 * Fixed assets and their depreciation.
 *
 * A fixed asset (pump, furniture, CCTV …) is an account the society adds
 * (accounts.ts: custom:<id> with `fixed`); older books can have one figure
 * for all of them ("fixedAssets"). Each year keeps the rates it used
 * (ratesOf), so a rate changed later leaves the older years alone. Once a
 * year it loses that share of its written-down value: what the last balance
 * sheet showed plus what was bought in the year, to the rupee, the way
 * housing societies' auditors work it out.
 *
 * The year's depreciation is saved as one adjustment (Dr Depreciation, Cr
 * each asset), so the auditor's own figure can replace a figure worked out
 * here, and nothing is charged that nobody has seen.
 */
import {
  type AccountsResult,
  type ChartConfig,
  type Journal,
  type JournalLine,
  accountInfo,
  isDebitNature,
  isFixedAsset,
} from "@/lib/accounts";
import { assetKind, isRunningCost, neverWearsOut, soundsBought } from "@/lib/assetNames";

export const DEPRECIATION = "exp:Depreciation";

/** financialYears/{id}/journals/{this}: the depreciation worked out on the Assets page. */
export const DEPRECIATION_JOURNAL = "depreciation";

/**
 * Usual rates on the written-down value, to choose from. No law fixes a
 * rate for a society: the rates its auditor already uses come first and are
 * kept from year to year. Otherwise the income-tax scale is followed, which
 * was different in older years: `start` is the calendar year the financial
 * year starts in.
 */
export function usualRates(start: number): Array<{ rate: number; label: string }> {
  const plant = plantRate(start);
  const computer = computerRate(start);
  const solar = solarRate(start);
  return [
    { rate: 5, label: "5% – building, water tank" },
    { rate: 10, label: "10% – furniture, fittings, shed, fire-fighting, intercom" },
    { rate: plant, label: `${plant}% – pump, lift, generator, CCTV, other machinery` },
    { rate: 30, label: "30% – many auditors' rate for CCTV, inverter, pump set" },
    ...(computer === solar
      ? [{ rate: computer, label: `${computer}% – computer, printer, solar equipment` }]
      : [
          { rate: computer, label: `${computer}% – computer, printer` },
          { rate: solar, label: `${solar}% – solar equipment` },
        ]),
  ];
}
const plantRate = (start: number) => (start >= 2005 ? 15 : 25);
const computerRate = (start: number) => (start >= 2017 ? 40 : 60);
const solarRate = (start: number) => (start >= 2017 ? 40 : start >= 2002 ? 80 : 100);

/** The usual rate for something of this name in that year; null when the name doesn't say what it is. */
export function usualRateFor(name: string, start: number): number | null {
  const kind = assetKind(name);
  return kind && { fittings: 10, plant: plantRate(start), computer: computerRate(start), solar: solarRate(start) }[kind];
}

/**
 * The rate to propose for a new asset: what the society already charges on
 * one of the same kind (the auditor's own rate, kept the same for all), else
 * the usual one; null when the name doesn't say what it is.
 */
export function proposedRate(name: string, start: number, assets: FixedAsset[]): number | null {
  const kind = assetKind(name);
  if (!kind) return null;
  const alike = assets.filter((a) => a.rate > 0 && assetKind(a.name) === kind);
  return alike.at(-1)?.rate ?? usualRateFor(name, start);
}

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

export interface Movement {
  /** As per the last balance sheet, in the account's own direction. */
  opening: number;
  /** What the year added. */
  added: number;
  /** Depreciation charged in the year (assets). */
  depreciation: number;
  /** What else the year took off: sold, written off, used. */
  less: number;
  closing: number;
}

/** How an account's balance changed during the year. */
export function movementOf(accounts: AccountsResult, account: string): Movement {
  const r = accounts.balances.get(account);
  const sign = isDebitNature(r?.info.type || "asset") ? 1 : -1;
  let added = 0;
  let depreciation = 0;
  let less = 0;
  let cameBack = 0;
  accounts.postings.forEach((p) => {
    const change = sign * p.lines.reduce((s, l) => (l.account === account ? s + l.amount : s), 0);
    if (p.takenBack === "year") cameBack += change;
    else if (change > 0) added += change;
    else if (p.lines.some((l) => l.account === DEPRECIATION && l.amount > 0)) depreciation -= change;
    else less -= change;
  });
  // A cheque of the year that came back is as if it had not come in.
  const offAdded = Math.min(Math.max(-cameBack, 0), added);
  const offLess = Math.min(Math.max(cameBack, 0), less);
  added += Math.max(cameBack, 0) - offLess - offAdded;
  less += Math.max(-cameBack, 0) - offAdded - offLess;
  return {
    opening: round2(sign * (r?.opening || 0)),
    added: round2(added),
    depreciation: round2(depreciation),
    less: round2(less),
    closing: round2(sign * (r?.closing || 0)),
  };
}

export interface FixedAsset {
  /** custom:<id>, or "fixedAssets" for the one figure of older books. */
  account: string;
  name: string;
  /** % a year; 0: none set. */
  rate: number;
}

/** financialYears/{id}/depreciationRates: account → % a year (0: none). */
export type RatesOfYear = Record<string, number>;
type YearWithRates = { depreciationRates?: RatesOfYear | null } | null | undefined;

const asRate = (n: unknown) => Math.min(Math.max(Number(n) || 0, 0), 100);

/**
 * The rate of each asset for a year: as saved with that year, else as the
 * year before had it, else the one the asset was added with.
 */
export function ratesOf(chart: ChartConfig | null | undefined, year?: YearWithRates, previousYear?: YearWithRates): RatesOfYear {
  const own = Object.entries(chart?.custom || {})
    .filter(([, c]) => isFixedAsset(c))
    .map(([id, c]) => [`custom:${id}`, asRate(c.rate)] as const);
  // A locked year keeps those it was printed with.
  const kept = chart?.audited?.outside;
  const saved = kept ? kept.rates || {} : { ...(previousYear?.depreciationRates || {}), ...(year?.depreciationRates || {}) };
  const listed = new Set([...own.map(([account]) => account), "fixedAssets"]);
  return {
    ...Object.fromEntries(own),
    ...Object.fromEntries(Object.entries(saved).filter(([account]) => listed.has(account)).map(([account, rate]) => [account, asRate(rate)])),
  };
}

/** Rates this year has that last year's books have differently since, e.g. corrected there afterwards. */
export function ratesChangedSince(chart: ChartConfig | null | undefined, year: YearWithRates, previousYear: YearWithRates): { account: string; name: string; now: number; last: number }[] {
  const now = ratesOf(chart, year, previousYear);
  const last = previousYear?.depreciationRates || {};
  return Object.keys(now)
    .filter((account) => last[account] !== undefined && asRate(last[account]) !== now[account])
    .map((account) => ({ account, name: chart?.custom?.[account.slice(7)]?.name || "Fixed assets (net of depreciation)", now: now[account], last: asRate(last[account]) }));
}

/** The society's fixed assets, in the order they were added. */
export function fixedAssets(chart: ChartConfig | null | undefined, rates: RatesOfYear = ratesOf(chart)): FixedAsset[] {
  return Object.entries(chart?.custom || {})
    .filter(([, c]) => isFixedAsset(c))
    .sort(([, a], [, b]) => (a.createdAt || 0) - (b.createdAt || 0))
    .map(([id, c]) => ({ account: `custom:${id}`, name: c.name, rate: rates[`custom:${id}`] || 0 }));
}

/**
 * Depreciation for a year at `rate` % on what the asset stood at. As the
 * auditors work it out: the value carried forward is rounded to the rupee
 * (half a rupee goes up) and the depreciation is the rest, so an asset
 * never carries paise into the next balance sheet.
 */
export function depreciationAt(rate: number, movement: Pick<Movement, "opening" | "added" | "less">): number {
  const base = round2(movement.opening + movement.added - movement.less);
  if (!(rate > 0) || base <= 0) return 0;
  const paise = Math.round(base * 100);
  const carried = Math.floor((paise * Math.max(100 - rate, 0) + 5000) / 10000);
  return round2(base - carried);
}

export interface AssetLine extends FixedAsset, Movement {
  /** What the rate comes to for the year. */
  worked: number;
}

/**
 * Every fixed asset with its year: the assets with a rate, and the single
 * "Fixed assets" figure when the books use it.
 */
export function assetRegister(
  accounts: AccountsResult,
  chart: ChartConfig | null | undefined,
  rates: RatesOfYear = ratesOf(chart),
): AssetLine[] {
  const list = fixedAssets(chart, rates);
  const lump = accounts.balances.get("fixedAssets");
  if (lump && (lump.opening || lump.debit || lump.credit)) {
    list.push({ account: "fixedAssets", name: accountInfo("fixedAssets", chart || undefined).name, rate: rates.fixedAssets || 0 });
  }
  return list.map((asset) => {
    const movement = movementOf(accounts, asset.account);
    return { ...asset, ...movement, worked: depreciationAt(asset.rate, movement) };
  });
}

/**
 * Money still in the year's expenses under a head that carries a fixed
 * asset's name ("CCTV & Camera"): most likely the asset was bought or added
 * to, and the cost belongs in the balance sheet ("Bought this year"), so
 * that only its depreciation is an expense. A repair stays where it is: this
 * is a question to the treasurer, not a mistake.
 */
export function purchasesInExpenses(
  accounts: AccountsResult,
  chart: ChartConfig | null | undefined,
): Array<{ account: string; name: string; /** The expense head's account and name. */ key: string; head: string; amount: number }> {
  const same = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  return fixedAssets(chart).flatMap((asset) => {
    const line = accounts.expenditure.find((l) => l.key.startsWith("exp:") && same(l.label) === same(asset.name) && l.amount > 0.004);
    return line ? [{ account: asset.account, name: asset.name, key: line.key, head: line.label, amount: line.amount }] : [];
  });
}

/**
 * What the balance sheet and the year's payments have that could be a fixed
 * asset too: the society's other items, unless their name or the heading
 * they were added under says they are money, and payments under a head named
 * like a thing ("CCTV & Camera").
 */
export function maybeAssets(
  accounts: AccountsResult,
  chart: ChartConfig | null | undefined,
): { items: Array<{ account: string; name: string; amount: number }>; payments: Array<{ key: string; head: string; amount: number }> } {
  const taken = new Set(purchasesInExpenses(accounts, chart).map((p) => p.key));
  return {
    items: Object.entries(chart?.custom || {})
      .filter(([, c]) => c.side !== "liability" && !c.fixed && !c.group && !neverWearsOut(c.name) && !isRunningCost(c.name))
      .map(([id, c]) => ({ account: `custom:${id}`, name: c.name, amount: round2(accounts.balances.get(`custom:${id}`)?.closing || 0) }))
      .filter((i) => i.amount > 0.004),
    payments: accounts.expenditure
      .filter((l) => l.key.startsWith("exp:") && l.amount > 0.004 && !taken.has(l.key) && soundsBought(l.label))
      .map((l) => ({ key: l.key, head: l.label, amount: l.amount })),
  };
}

/** In the year's books and added as a fixed asset, though the name says it is money: kept out of the list. */
export const notAssets = (accounts: AccountsResult, chart: ChartConfig | null | undefined): Array<{ name: string; kind: "members" | "money" }> =>
  Object.entries(chart?.custom || {}).flatMap(([id, c]) => {
    const kind = c.fixed && c.side !== "liability" ? neverWearsOut(c.name) : null;
    const balance = accounts.balances.get(`custom:${id}`);
    return kind && (balance?.opening || balance?.closing) ? [{ name: c.name, kind }] : [];
  });

/** "@ 10%" when the depreciation charged is what the asset's rate comes to. */
export function rateCharged(asset: Pick<AssetLine, "rate" | "worked" | "depreciation">): string {
  return asset.rate > 0 && asset.depreciation > 0 && Math.abs(asset.depreciation - asset.worked) < 1 ? ` @ ${asset.rate}%` : "";
}

/** financialYears/{id}/assetCosts: account → what was paid for it in all, up to the year's first day. */
export type AssetCosts = Record<string, number>;
type YearWithCosts = { assetCosts?: AssetCosts | null; lock?: unknown; chartSnapshot?: ChartConfig | null } | null | undefined;
/** What was kept with the lock of a year; null for an open one, and for years locked before it was. */
const keptWith = (year: YearWithCosts) => (year?.lock ? year.chartSnapshot?.audited?.outside || null : null);

/** The original cost on the last day of what stood at `cost` on the first: with what was bought, less the share that was sold. */
export function costAtEnd(cost: number, m: Pick<Movement, "opening" | "added" | "less">): number {
  const worth = m.opening + m.added;
  const gone = m.less > 0.004 && worth > 0.004 ? Math.min(m.less / worth, 1) : 0;
  return round2((cost + m.added) * (1 - gone));
}

/**
 * The original cost of each asset on the year's first day, where it is known:
 * as typed for the year, else what the year before comes to, else nil for
 * one that began in the year. null while the society doesn't keep costs, so
 * that nothing of them is printed. A locked year keeps those it was printed
 * with, and the year after it goes on from them.
 */
export function costsOf(accounts: AccountsResult, assets: string[], year: YearWithCosts, previousYear: YearWithCosts, previousAccounts: AccountsResult | null): AssetCosts | null {
  const kept = keptWith(year);
  if (kept) return kept.costs || null;
  const before = year?.lock ? null : keptWith(previousYear)?.costs || previousYear?.assetCosts;
  if (!year?.assetCosts && !before) return null;
  const out: AssetCosts = {};
  assets.forEach((account) => {
    const typed = year?.assetCosts?.[account];
    const last = before && previousAccounts ? movementOf(previousAccounts, account) : null;
    const lastCost = before?.[account] ?? (last && Math.abs(last.opening) < 0.005 ? 0 : undefined);
    if (typed !== undefined && typed !== null) out[account] = Number(typed) || 0;
    else if (last && lastCost !== undefined) out[account] = costAtEnd(Number(lastCost) || 0, last);
    else if (Math.abs(movementOf(accounts, account).opening) < 0.005) out[account] = 0;
  });
  return out;
}

/** What is left over or lost when an asset is sold or scrapped. */
export const SALE_LOSS = "exp:Loss on assets sold or scrapped";
export const SALE_PROFIT = "inc:Profit on assets sold";

/**
 * An asset sold or scrapped: its value goes out of the balance sheet, the
 * money received for it isn't income by itself, and only the difference is
 * the year's loss or profit.
 */
export function saleJournal({
  asset,
  value,
  received,
  head,
  date,
}: {
  asset: { account: string; name: string };
  /** What the books have for what is sold. */
  value: number;
  /** Money received for it, entered under `head`. */
  received: number;
  head: string;
  date: number;
}): Omit<StoredJournal, "createdAt" | "byEmail"> {
  const difference = round2(received - value);
  return {
    date,
    narration: received > 0 ? `${asset.name} sold for ₹${received.toLocaleString("en-IN")}` : `${asset.name} scrapped, nothing received`,
    preset: "asset-sold",
    reverseNextYear: false,
    lines: [
      ...(received > 0 ? [{ account: head, debit: round2(received), credit: 0 }] : []),
      ...(difference < 0 ? [{ account: SALE_LOSS, debit: -difference, credit: 0 }] : []),
      ...(value > 0 ? [{ account: asset.account, debit: 0, credit: round2(value) }] : []),
      ...(difference > 0 ? [{ account: SALE_PROFIT, debit: 0, credit: difference }] : []),
    ],
  };
}

type StoredJournal = Omit<Journal, "id">;

/** Depreciation of the year entered by hand in Adjustments, per asset (not the Assets page's own). */
export function depreciationByHand(journals: Record<string, StoredJournal> | null | undefined): Map<string, number> {
  const out = new Map<string, number>();
  Object.entries(journals || {}).forEach(([id, j]) => {
    const lines = j.lines || [];
    if (id === DEPRECIATION_JOURNAL || !lines.some((l) => l.account === DEPRECIATION && Number(l.debit) > 0)) return;
    lines.forEach((l) => {
      const amount = (Number(l.credit) || 0) - (Number(l.debit) || 0);
      if (l.account !== DEPRECIATION && amount > 0) out.set(l.account, round2((out.get(l.account) || 0) + amount));
    });
  });
  return out;
}

/** What the Assets page saved for the year, per asset. */
export function depreciationSaved(journals: Record<string, StoredJournal> | null | undefined): Map<string, number> {
  const out = new Map<string, number>();
  (journals?.[DEPRECIATION_JOURNAL]?.lines || []).forEach((l) => {
    if (l.account !== DEPRECIATION && Number(l.credit) > 0) out.set(l.account, round2(Number(l.credit)));
  });
  return out;
}

/** The adjustment for the year's depreciation; null when every amount is nil. */
export function depreciationJournal(
  amounts: Array<{ account: string; name: string; rate: number; amount: number }>,
  date: number,
  yearLabel: string,
): Omit<StoredJournal, "createdAt" | "byEmail"> | null {
  const charged = amounts.map((a) => ({ ...a, amount: round2(a.amount) })).filter((a) => a.amount > 0);
  if (!charged.length) return null;
  const lines: JournalLine[] = [
    { account: DEPRECIATION, debit: round2(charged.reduce((s, a) => s + a.amount, 0)), credit: 0 },
    ...charged.map((a) => ({ account: a.account, debit: 0, credit: a.amount })),
  ];
  return {
    date,
    narration: `Depreciation for ${yearLabel}: ${charged.map((a) => `${a.name}${a.rate ? ` @ ${a.rate}%` : ""}`).join(", ")}`,
    preset: "depreciation",
    reverseNextYear: false,
    lines,
  };
}
