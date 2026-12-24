/**
 * Fixed assets and their depreciation.
 *
 * A fixed asset (pump, furniture, CCTV …) is an account the society adds
 * with a depreciation rate (accounts.ts: custom:<id> with `fixed`). Once a
 * year it loses that share of its written-down value: what the last balance
 * sheet showed plus what was bought in the year, to the rupee, the way
 * housing societies' auditors work it out.
 *
 * The year's depreciation is saved as one adjustment (Dr Depreciation, Cr
 * each asset), so the auditor's own figure can replace a figure worked out
 * here, and nothing is charged that nobody has seen.
 */
import { type AccountsResult, type ChartConfig, type Journal, type JournalLine, accountInfo, isDebitNature } from "@/lib/accounts";

export const DEPRECIATION = "exp:Depreciation";

/** financialYears/{id}/journals/{this}: the depreciation worked out on the Assets page. */
export const DEPRECIATION_JOURNAL = "depreciation";

/**
 * Usual rates on the written-down value, to choose from. No law fixes a
 * rate: the auditor's own scale comes first (many take 10% and 30%), the
 * income-tax scale otherwise (5, 10, 15, 40%).
 */
export const USUAL_RATES: Array<{ rate: number; label: string }> = [
  { rate: 5, label: "5% – building, when the society depreciates it" },
  { rate: 10, label: "10% – furniture, fittings, sheds, fire-fighting system" },
  { rate: 15, label: "15% – pumps, lift, generator, other machinery" },
  { rate: 30, label: "30% – many auditors' rate for pump sets, CCTV, inverter" },
  { rate: 40, label: "40% – computer, printer, solar equipment" },
];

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
  accounts.postings.forEach((p) => {
    const change = sign * p.lines.reduce((s, l) => (l.account === account ? s + l.amount : s), 0);
    if (change > 0) added += change;
    else if (p.lines.some((l) => l.account === DEPRECIATION && l.amount > 0)) depreciation -= change;
    else less -= change;
  });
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

/** The society's fixed assets, in the order they were added. */
export function fixedAssets(chart: ChartConfig | null | undefined): FixedAsset[] {
  return Object.entries(chart?.custom || {})
    .filter(([, c]) => c.side !== "liability" && c.fixed)
    .sort(([, a], [, b]) => (a.createdAt || 0) - (b.createdAt || 0))
    .map(([id, c]) => ({ account: `custom:${id}`, name: c.name, rate: Number(c.rate) > 0 ? Number(c.rate) : 0 }));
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
export function assetRegister(accounts: AccountsResult, chart: ChartConfig | null | undefined): AssetLine[] {
  const list = fixedAssets(chart);
  const lump = accounts.balances.get("fixedAssets");
  if (lump && (lump.opening || lump.debit || lump.credit)) {
    list.push({ account: "fixedAssets", name: accountInfo("fixedAssets", chart || undefined).name, rate: 0 });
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

/** "@ 10%" when the depreciation charged is what the asset's rate comes to. */
export function rateCharged(asset: Pick<AssetLine, "rate" | "worked" | "depreciation">): string {
  return asset.rate > 0 && asset.depreciation > 0 && Math.abs(asset.depreciation - asset.worked) < 1 ? ` @ ${asset.rate}%` : "";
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
