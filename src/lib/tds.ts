/**
 * TDS a housing society deducts from its payments.
 *
 * Rates and limits from 1 April 2025 (Finance Act 2025), carried into the
 * Income-tax Act, 2025 from 1 April 2026 (section 393; challan ITNS 281N,
 * statement Form 140, certificate Form 131):
 *   contractors (194C)       1% individual/HUF, 2% others; one bill over
 *                            ₹30,000 or the year's total over ₹1,00,000
 *   professional fees (194J) 10%; year's total over ₹50,000
 *   technical services       2%;  year's total over ₹50,000
 *   rent of building (194-I) 10%; over ₹50,000 for a month
 *   rent of machinery        2%;  over ₹50,000 for a month
 *   no PAN                   20%
 * Before 1 April 2025 the limit for fees was ₹30,000 a year, and for rent
 * ₹2,40,000 a year. Before April 2021 rates changed often: those years are
 * left to the auditor.
 * GST that a bill shows separately carries no TDS (CBDT circular 23/2017).
 * TDS deducted in a month is paid by the 7th of the next month (30 April
 * for March); late payment costs 1.5% a month or part of a month.
 */
import { getFinancialYearRange } from "@/lib/memberDues";

export type TdsNature = "contractor" | "professional" | "technical" | "rent-building" | "rent-plant" | "none";
export type VendorKind = "individual" | "other";

/** societies/{id}/vendors/{id} */
export interface Vendor {
  id: string;
  name: string;
  pan?: string;
  kind: VendorKind;
  nature: TdsNature;
  phone?: string;
  gstin?: string;
  note?: string;
  createdAt?: number;
  /** No longer offered for new payments; kept for the years that name it. */
  unused?: boolean | null;
}

export interface TdsEntry {
  id: string;
  date: number;
  amount: number;
  transactionType: "income" | "expense";
  expenseType?: string;
  vendorId?: string | null;
  tdsAmount?: number | null;
  /** GST the bill shows separately: part of the bill, but without TDS. */
  gstAmount?: number | null;
  tdsSection?: string | null;
  payee?: string | null;
  reason?: string;
  paymentRef?: string | null;
}

export const NATURE_LABELS: Record<TdsNature, string> = {
  contractor: "Contractor / work (repairs, painting, security, housekeeping, AMC)",
  professional: "Professional fees (audit, legal, architect)",
  technical: "Technical services",
  "rent-building": "Rent of land, building or furniture",
  "rent-plant": "Rent of machinery or equipment",
  none: "No TDS (goods, utilities, salaries …)",
};

export const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const TAN_PATTERN = /^[A-Z]{4}[0-9]{5}[A-Z]$/;

/** Kind of holder from the 4th letter of a PAN (P person, H HUF; others are firms, companies, AOPs …). */
export function kindFromPan(pan?: string): VendorKind | null {
  const p = (pan || "").toUpperCase();
  if (!PAN_PATTERN.test(p)) return null;
  return p[3] === "P" || p[3] === "H" ? "individual" : "other";
}

export interface TdsRule {
  nature: TdsNature;
  section: string;
  rate: number;
  /** One bill above this needs TDS. */
  single?: number;
  /** The year's total above this needs TDS. */
  yearly?: number;
  /** A month's total above this needs TDS (rent). */
  monthly?: number;
  /** Payment code on the challan and the statement, under the 2025 Act. */
  code?: string;
  /** Rates and limits of so long ago that the auditor has to say. */
  unsure?: boolean;
}

/** From FY 2026-27 the Income-tax Act, 2025 applies (TDS in section 393). */
export const isNewAct = (yearStart: number) => new Date(yearStart).getFullYear() >= 2026;

/** What the challan, the quarterly statement and the vendor's certificate are called. */
export const tdsPapers = (yearStart: number) =>
  isNewAct(yearStart)
    ? { challan: "ITNS 281N", statement: "Form 140", certificate: "Form 131" }
    : { challan: "ITNS 281", statement: "Form 26Q", certificate: "Form 16A" };

export function tdsRule(nature: TdsNature, kind: VendorKind, hasPan: boolean, yearStart: number): TdsRule | null {
  if (nature === "none") return null;
  const act = isNewAct(yearStart);
  const sec = (old: string, label: string) => (act ? `s.393 (${label})` : old);
  const from = new Date(yearStart).getFullYear();
  const fees = from >= 2025 ? 50000 : 30000;
  const rent = from >= 2025 ? { monthly: 50000 } : { yearly: 240000 };
  let rule: TdsRule;
  switch (nature) {
    case "contractor":
      rule = { nature, section: sec("194C", "contractors"), rate: kind === "individual" ? 1 : 2, single: 30000, yearly: 100000, code: kind === "individual" ? "1023" : "1024" };
      break;
    case "professional":
      rule = { nature, section: sec("194J", "professional fees"), rate: 10, yearly: fees, code: "1027" };
      break;
    case "technical":
      rule = { nature, section: sec("194J", "technical services"), rate: 2, yearly: fees, code: "1026" };
      break;
    case "rent-building":
      rule = { nature, section: sec("194-I", "rent"), rate: 10, ...rent, code: "1009" };
      break;
    case "rent-plant":
      rule = { nature, section: sec("194-I", "rent of machinery"), rate: 2, ...rent, code: "1008" };
      break;
  }
  if (!act) delete rule.code;
  if (from < 2021) rule.unsure = true;
  if (!hasPan) rule = { ...rule, rate: Math.max(20, rule.rate) };
  return rule;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
const gross = (t: TdsEntry) => round2((Number(t.amount) || 0) + (Number(t.tdsAmount) || 0));
/** The part of the bill TDS is worked out on: without the GST. */
const taxable = (t: TdsEntry) => round2(gross(t) - (Number(t.gstAmount) || 0));
const withPan = (vendor: Vendor) => PAN_PATTERN.test((vendor.pan || "").toUpperCase());
const monthKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export interface TdsAdvice {
  rule: TdsRule | null;
  /** TDS is needed on this bill. */
  applies: boolean;
  amount: number;
  /** Why (or why not), in plain words. */
  reason: string;
  paidBefore: number;
}

/**
 * Should TDS be deducted from a bill of `bill` (before TDS, without GST) to
 * `vendor` on `date`? `others` are the year's other payments (all vendors; filtered here).
 * Once the year's limit is crossed, TDS is due on the whole year's payments,
 * so the shortfall on earlier bills is added.
 */
export function adviseTds(
  vendor: Vendor,
  bill: number,
  date: number,
  others: TdsEntry[],
  yearStart: number,
  excludeId?: string,
): TdsAdvice {
  const advice = adviceOf(vendor, bill, date, others, yearStart, excludeId);
  if (!advice.rule?.unsure) return advice;
  const old = "The rates and limits were different before April 2021: check with the auditor.";
  return { ...advice, reason: advice.applies ? `${advice.reason} ${old}` : old };
}

function adviceOf(vendor: Vendor, bill: number, date: number, others: TdsEntry[], yearStart: number, excludeId?: string): TdsAdvice {
  const rule = tdsRule(vendor.nature, vendor.kind, withPan(vendor), yearStart);
  const mine = others.filter(
    (t) => t.transactionType === "expense" && t.vendorId === vendor.id && t.id !== excludeId && t.date <= date,
  );
  const paidBefore = round2(mine.reduce((s, t) => s + taxable(t), 0));
  if (!rule) return { rule, applies: false, amount: 0, reason: "No TDS for this kind of payment.", paidBefore };
  if (rule.monthly) {
    const month = mine.filter((t) => monthKey(t.date) === monthKey(date));
    const total = month.reduce((s, t) => s + taxable(t), 0) + bill;
    if (total > rule.monthly) {
      // The limit is the month's: an earlier payment of the same month counts too.
      const before = month.reduce((s, t) => s + (Number(t.tdsAmount) || 0), 0);
      return {
        rule,
        applies: true,
        amount: Math.max(0, Math.round((total * rule.rate) / 100 - before)),
        reason: `Rent for the month comes to more than ${rupees(rule.monthly)}: ${rule.rate}% under ${rule.section}.`,
        paidBefore,
      };
    }
    return { rule, applies: false, amount: 0, reason: `Rent up to ${rupees(rule.monthly)} a month needs no TDS.`, paidBefore };
  }
  const total = paidBefore + bill;
  const overSingle = rule.single !== undefined && bill > rule.single;
  const overYear = rule.yearly !== undefined && total > rule.yearly;
  if (!overSingle && !overYear) {
    return {
      rule,
      applies: false,
      amount: 0,
      reason: `No TDS yet: ${rule.single ? `this bill is within ${rupees(rule.single)} and ` : ""}the year's payments (${rupees(total)}) are within ${rupees(rule.yearly || 0)}.`,
      paidBefore,
    };
  }
  // Crossing the year's limit: TDS on earlier bills too, less what was deducted.
  const deductedBefore = mine.reduce((s, t) => s + (Number(t.tdsAmount) || 0), 0);
  const base = overYear ? total : bill;
  const due = Math.max(0, Math.round((base * rule.rate) / 100 - (overYear ? deductedBefore : 0)));
  return {
    rule,
    applies: true,
    amount: due,
    reason: overYear
      ? `The year's payments to ${vendor.name} come to ${rupees(total)}, over ${rupees(rule.yearly || 0)}: ${rule.rate}% on the whole amount under ${rule.section}${deductedBefore ? `, less ${rupees(deductedBefore)} already deducted` : ""}.`
      : `One bill over ${rupees(rule.single || 0)}: ${rule.rate}% under ${rule.section}.`,
    paidBefore,
  };
}

/** The TDS of a bill, and what is then paid: always the bill (with its GST) less the TDS. */
export function workOutTds(
  vendor: Vendor | undefined,
  { bill, gst = 0 }: { bill: number; gst?: number },
  date: number,
  others: TdsEntry[],
  yearStart: number,
  excludeId?: string,
): { tds: number; paid: number } {
  const advice = vendor && bill > 0 ? adviseTds(vendor, round2(bill - gst), date, others, yearStart, excludeId) : null;
  const tds = advice?.applies ? advice.amount : 0;
  return { tds, paid: round2(bill - tds) };
}

/** One month's bill in an expense added for several months at once. */
export interface SeriesBill {
  key: string;
  date: number;
  /** Before TDS. */
  bill: number;
  /** GST in it, when the bill shows it separately. */
  gst?: number;
  /** TDS typed by hand for this bill, when it differs from the advice. */
  tds?: number;
}

/**
 * TDS on several bills to one vendor added at once, in date order: each
 * bill is advised as if the ones before it were already entered, so the
 * month the year's limit is crossed carries the catch-up on the earlier
 * bills, and later months their own share.
 */
export function adviseTdsSeries(
  vendor: Vendor,
  bills: SeriesBill[],
  others: TdsEntry[],
  yearStart: number,
): Record<string, { advice: TdsAdvice; tds: number }> {
  const result: Record<string, { advice: TdsAdvice; tds: number }> = {};
  const entered: TdsEntry[] = [...others];
  [...bills]
    .sort((a, b) => a.date - b.date)
    .forEach((b) => {
      const advice = adviseTds(vendor, round2(b.bill - (b.gst || 0)), b.date, entered, yearStart);
      const tds = b.tds !== undefined && Number.isFinite(b.tds) ? round2(b.tds) : advice.applies ? advice.amount : 0;
      result[b.key] = { advice, tds };
      if (b.bill > 0) {
        entered.push({
          id: `new:${b.key}`,
          date: b.date,
          amount: round2(b.bill - tds),
          transactionType: "expense",
          vendorId: vendor.id,
          tdsAmount: tds,
          gstAmount: b.gst || null,
        });
      }
    });
  return result;
}

/** TDS deducted on `date` must be paid by this date. */
export function tdsDueDate(date: number): number {
  const d = new Date(date);
  if (d.getMonth() === 2) return new Date(d.getFullYear(), 3, 30).getTime();
  return new Date(d.getFullYear(), d.getMonth() + 1, 7).getTime();
}

/**
 * Months for interest at 1.5% "a month or part of a month", counted as the
 * calendar months from deduction to payment, both included (as TRACES does):
 * deducted 20 May, paid 8 June = 2 months.
 */
export function monthsOrPart(from: number, to: number): number {
  if (to <= from) return 0;
  const a = new Date(from);
  const b = new Date(to);
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + 1;
}

/** TDS held back in an earlier year and still owed when the year began. */
export interface TdsOwed {
  date: number;
  amount: number;
}

/** The entries of other years that a year's TDS depends on. */
export interface TdsAround {
  /** Still owed from before (tdsAround). */
  owed?: TdsOwed[];
  /** Next year's entries: March's TDS is paid in April. */
  later?: TdsEntry[];
}

interface Settled {
  date: number;
  amount: number;
  /** The payment it was held back from; none for what an earlier year owed. */
  entry?: TdsEntry;
  left: number;
  payments: Array<{ date: number; amount: number; entry: TdsEntry }>;
}

const dayOf = (ms: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
};

/** The oldest TDS is settled by the oldest payment, but never by one made before it was held back. */
function settleTds(entries: TdsEntry[], { owed = [], later = [] }: TdsAround = {}, paidHeads = ["TDS Paid"]) {
  const paidIn = (list: TdsEntry[]) => list.filter((t) => t.transactionType === "expense" && paidHeads.includes(t.expenseType || ""));
  const held: Settled[] = [
    ...owed.map((o) => ({ date: o.date, amount: o.amount, left: round2(o.amount), payments: [] })),
    ...entries
      .filter((t) => t.transactionType === "expense" && (Number(t.tdsAmount) || 0) > 0)
      .map((t) => ({ date: t.date, amount: round2(Number(t.tdsAmount) || 0), left: round2(Number(t.tdsAmount) || 0), entry: t, payments: [] })),
  ].sort((a, b) => a.date - b.date);
  const settle = (payments: TdsEntry[]) => {
    let over = 0;
    [...payments]
      .sort((a, b) => a.date - b.date)
      .forEach((entry) => {
        let left = round2(Number(entry.amount) || 0);
        held.forEach((h) => {
          if (left <= 0.004 || h.left <= 0.004 || dayOf(h.date) > dayOf(entry.date)) return;
          const amount = Math.min(left, h.left);
          left = round2(left - amount);
          h.left = round2(h.left - amount);
          h.payments.push({ date: entry.date, amount, entry });
        });
        over = round2(over + left);
      });
    return over;
  };
  const over = settle(paidIn(entries));
  settle(paidIn(later));
  return { held, over };
}

/**
 * What was still owed on the first day: the amount the year's opening balance
 * sheet has (null: it has no opening figures), with the dates of last year's
 * TDS that wasn't paid by then. What those don't explain is taken as March's.
 */
export function tdsOwedAtStart({
  opening,
  yearStart,
  previous,
}: {
  opening: number | null;
  yearStart: number;
  /** `owed`: when it began. */
  previous?: { entries: TdsEntry[]; owed: TdsOwed[] } | null;
}): TdsOwed[] {
  const before = new Date(yearStart);
  const open = previous ? settleTds(previous.entries, { owed: previous.owed }).held.filter((h) => h.left > 0.004) : [];
  if (opening === null) return open.map((h) => ({ date: h.date, amount: h.left }));
  const out: TdsOwed[] = [];
  let left = round2(opening);
  [...open].reverse().forEach((h) => {
    const amount = Math.min(left, h.left);
    if (amount <= 0.004) return;
    out.unshift({ date: h.date, amount });
    left = round2(left - amount);
  });
  if (left > 0.004) out.push({ date: new Date(before.getFullYear(), before.getMonth(), 0).getTime(), amount: left });
  return out;
}

/** What the balance sheet of a year's first day has as TDS owed; null when it has no figures at all. */
export const openingTds = (year: YearOfTds["year"] | null): number | null => {
  const items = Object.values(year?.openingBalances || {});
  return items.length ? items.reduce((sum, i) => (i.account === "tdsPayable" ? sum + (Number(i.amount) || 0) : sum), 0) : null;
};

/** Paid to the government above all TDS held back until then: interest or a late fee, or TDS missing on a payment. */
export const tdsPaidOver = (entries: TdsEntry[], owed: TdsOwed[] = []): number => settleTds(entries, { owed }).over;

export interface TdsMonth {
  key: string;
  month: number;
  deducted: number;
  dueDate: number;
  /** Paid towards this month's TDS (oldest TDS is paid first). */
  paid: number;
  /** When the last of it was paid (null while unpaid). */
  paidOn: number | null;
  status: "nil" | "on-time" | "late" | "unpaid" | "part";
  /** Not all paid, and the last day for it is over. */
  overdue: boolean;
  /** 1.5% a month or part, on amounts paid late or still unpaid (to `asOf`). */
  interest: number;
  /** TDS of an earlier year, still owed when this one began. */
  earlier?: boolean;
}

/**
 * TDS deducted and paid, month by month. `paidHeads` are the expense heads
 * that record payment of TDS to the government.
 */
export function tdsMonths(entries: TdsEntry[], asOf: number, paidHeads = ["TDS Paid"], around: TdsAround = {}): TdsMonth[] {
  const months = new Map<string, TdsMonth>();
  settleTds(entries, around, paidHeads).held.forEach((h) => {
    const key = monthKey(h.date);
    let m = months.get(key);
    if (!m) {
      const d = new Date(h.date);
      m = {
        key,
        month: new Date(d.getFullYear(), d.getMonth(), 1).getTime(),
        deducted: 0,
        dueDate: tdsDueDate(h.date),
        paid: 0,
        paidOn: null,
        status: "nil",
        overdue: false,
        interest: 0,
        ...(h.entry ? {} : { earlier: true }),
      };
      months.set(key, m);
    }
    m.deducted = round2(m.deducted + h.amount);
    h.payments.forEach((p) => {
      m.paid = round2(m.paid + p.amount);
      m.paidOn = Math.max(m.paidOn || 0, p.date);
      if (dayOf(p.date) > m.dueDate) {
        m.status = "late";
        m.interest += (p.amount * 1.5 * monthsOrPart(h.date, p.date)) / 100;
      }
    });
    if (h.left > 0.004 && dayOf(asOf) > m.dueDate) {
      m.overdue = true;
      m.interest += (h.left * 1.5 * monthsOrPart(h.date, asOf)) / 100;
    }
  });
  months.forEach((m) => {
    m.interest = Math.round(m.interest);
    if (m.deducted <= 0) m.status = "nil";
    else if (m.paid + 0.004 < m.deducted) m.status = m.paid > 0 ? "part" : "unpaid";
    else if (m.status !== "late") m.status = "on-time";
  });
  return Array.from(months.values()).sort((a, b) => a.month - b.month);
}

/** A year with its entries. */
export interface YearOfTds {
  year: { year?: string; openingBalances?: Record<string, { account: string; amount: number }> | null };
  entries: object[];
}

/** What was still owed when a year began, and the entries of the next one, out of the years loaded. */
export function tdsAround(label: string | undefined, years: YearOfTds[]): Required<TdsAround> {
  const dated = years.flatMap(({ year, entries }) => {
    const range = getFinancialYearRange(year.year);
    return range ? [{ ...range, opening: openingTds(year), entries: entries as TdsEntry[] }] : [];
  });
  const owedAt = (of: (typeof dated)[number]): TdsOwed[] => {
    const before = dated.find((y) => y.end === of.start);
    return tdsOwedAtStart({ opening: of.opening, yearStart: of.start, previous: before && { entries: before.entries, owed: owedAt(before) } });
  };
  const own = dated.find((y) => y.start === getFinancialYearRange(label)?.start);
  return { owed: own ? owedAt(own) : [], later: dated.find((y) => y.start === own?.end)?.entries ?? [] };
}

/**
 * The months of one year out of the years loaded. It begins with what was
 * still owed on its first day (marked `earlier`): without that, April's
 * payment of March's tax would count for April, and so on to the last month.
 */
export function tdsOfYear(label: string | undefined, years: YearOfTds[], asOf: number): TdsMonth[] {
  const start = getFinancialYearRange(label)?.start;
  const own = years.find(({ year }) => getFinancialYearRange(year.year)?.start === start);
  return own ? tdsMonths(own.entries as TdsEntry[], asOf, undefined, tdsAround(label, years)) : [];
}

/** Quarterly TDS statement (Form 26Q, now Form 140) due dates of a financial year. */
export function returnDueDates(yearStart: number): Array<{ quarter: string; due: number }> {
  const y = new Date(yearStart).getFullYear();
  return [
    { quarter: "Apr–Jun", due: new Date(y, 6, 31).getTime() },
    { quarter: "Jul–Sep", due: new Date(y, 9, 31).getTime() },
    { quarter: "Oct–Dec", due: new Date(y + 1, 0, 31).getTime() },
    { quarter: "Jan–Mar", due: new Date(y + 1, 4, 31).getTime() },
  ];
}

const QUARTERS = ["Jan–Mar", "Apr–Jun", "Jul–Sep", "Oct–Dec"];

/** One payment TDS was held back from, as the quarterly statement asks for it. */
export interface TdsListRow {
  id: string;
  quarter: string;
  name: string;
  pan: string;
  section: string;
  code: string;
  date: number;
  bill: number;
  /** The bill without GST. */
  value: number;
  tds: number;
  /** When the last of it was paid to the government; null while any is unpaid. */
  paidOn: number | null;
  /** What was noted with the payment to the government. */
  challan: string;
}

/** The year's TDS for the quarterly statements, by date. */
export function tdsList(vendors: Vendor[], entries: TdsEntry[], yearStart: number, around: TdsAround = {}): TdsListRow[] {
  return settleTds(entries, around).held.flatMap(({ entry, date, amount, left, payments }) => {
    if (!entry) return [];
    const vendor = vendors.find((v) => v.id === entry.vendorId);
    const rule = vendor ? tdsRule(vendor.nature, vendor.kind, withPan(vendor), yearStart) : null;
    return [
      {
        id: entry.id,
        quarter: QUARTERS[Math.floor(new Date(date).getMonth() / 3)],
        name: vendor?.name || entry.payee || "",
        pan: vendor?.pan || "",
        section: entry.tdsSection || rule?.section || "",
        code: rule?.code || "",
        date,
        bill: gross(entry),
        value: taxable(entry),
        tds: amount,
        paidOn: left > 0.004 || !payments.length ? null : Math.max(...payments.map((p) => p.date)),
        challan: Array.from(new Set(payments.map((p) => [p.entry.reason, p.entry.paymentRef].filter(Boolean).join(", ")).filter(Boolean))).join("; "),
      },
    ];
  });
}

/** Heads that are never paid to a contractor or professional. */
const NEVER_TDS = new Set([
  "Electric Bill",
  "Water Bill",
  "Property Tax",
  "N.A.Tax",
  "Fixed Deposit",
  "Contra",
  "Advance Return",
  "Electric Deposit",
  "Bank Charges",
  "TDS Paid",
  "Donation",
  "Conveyance",
  "Salary",
  "Pump Operator Salary",
]);
/** Paid to the society's own staff, unless an agency sends them. */
const STAFF = new Set(["Sweeper Salary", "Security Guard Salary"]);

/** Payments of ₹30,000 or more that name no vendor. */
export const paymentsWithoutVendor = <T extends TdsEntry>(entries: T[]): T[] =>
  entries.filter(
    (t) =>
      t.transactionType === "expense" &&
      !t.vendorId &&
      (Number(t.amount) || 0) >= 30000 &&
      !NEVER_TDS.has(t.expenseType || "") &&
      !STAFF.has(t.expenseType || ""),
  );

/** Payees that are no vendors (or heads, where no name was entered) with over ₹1,00,000 in the year, the most first. */
export function payeesWithoutVendor(entries: TdsEntry[]): Array<{ name: string; total: number }> {
  const totals = new Map<string, { name: string; total: number }>();
  entries.forEach((t) => {
    if (t.transactionType !== "expense" || t.vendorId || NEVER_TDS.has(t.expenseType || "")) return;
    const name = (t.payee || "").trim() || t.expenseType || "";
    if (!name) return;
    const key = name.toLowerCase();
    const sum = totals.get(key) || { name, total: 0 };
    totals.set(key, { ...sum, total: round2(sum.total + gross(t)) });
  });
  return Array.from(totals.values()).filter((p) => p.total > 100000).sort((a, b) => b.total - a.total);
}

export interface VendorYear {
  vendor: Vendor;
  payments: number;
  /** Bills before TDS. */
  gross: number;
  deducted: number;
  /** TDS the rules ask for on the year's payments. */
  expected: number;
  rule: TdsRule | null;
}

/** Each vendor's year: payments, TDS deducted, TDS the rules ask for. */
export function vendorYear(vendors: Vendor[], entries: TdsEntry[], yearStart: number): VendorYear[] {
  return vendors.map((vendor) => {
    const mine = entries.filter((t) => t.transactionType === "expense" && t.vendorId === vendor.id);
    const rule = tdsRule(vendor.nature, vendor.kind, withPan(vendor), yearStart);
    const totalGross = round2(mine.reduce((s, t) => s + gross(t), 0));
    const deducted = round2(mine.reduce((s, t) => s + (Number(t.tdsAmount) || 0), 0));
    const base = round2(mine.reduce((s, t) => s + taxable(t), 0));
    let expected = 0;
    if (rule && !rule.unsure) {
      if (rule.monthly) {
        const byMonth = new Map<string, number>();
        mine.forEach((t) => byMonth.set(monthKey(t.date), (byMonth.get(monthKey(t.date)) || 0) + taxable(t)));
        byMonth.forEach((v) => {
          if (v > (rule.monthly || 0)) expected += (v * rule.rate) / 100;
        });
      } else if (rule.yearly !== undefined && base > rule.yearly) {
        expected = (base * rule.rate) / 100;
      } else if (rule.single !== undefined) {
        mine.forEach((t) => {
          if (taxable(t) > (rule.single || 0)) expected += (taxable(t) * rule.rate) / 100;
        });
      }
    }
    return { vendor, payments: mine.length, gross: totalGross, deducted, expected: Math.round(expected), rule };
  });
}
