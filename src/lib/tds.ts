/**
 * TDS a housing society deducts from its payments.
 *
 * Rates and limits from 1 April 2025 (Finance Act 2025), carried into the
 * Income-tax Act, 2025 from 1 April 2026 (section 393):
 *   contractors (194C)       1% individual/HUF, 2% others; one bill over
 *                            ₹30,000 or the year's total over ₹1,00,000
 *   professional fees (194J) 10%; year's total over ₹50,000
 *   technical services       2%;  year's total over ₹50,000
 *   rent of building (194-I) 10%; over ₹50,000 for a month
 *   rent of machinery        2%;  over ₹50,000 for a month
 *   no PAN                   20%
 * TDS deducted in a month is paid by the 7th of the next month (30 April
 * for March); late payment costs 1.5% a month or part of a month.
 */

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
}

export interface TdsEntry {
  id: string;
  date: number;
  amount: number;
  transactionType: "income" | "expense";
  expenseType?: string;
  vendorId?: string | null;
  tdsAmount?: number | null;
  reason?: string;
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
}

/** From FY 2026-27 the Income-tax Act, 2025 applies (TDS in section 393). */
export const isNewAct = (yearStart: number) => new Date(yearStart).getFullYear() >= 2026;

export function tdsRule(nature: TdsNature, kind: VendorKind, hasPan: boolean, yearStart: number): TdsRule | null {
  if (nature === "none") return null;
  const act = isNewAct(yearStart);
  const sec = (old: string, label: string) => (act ? `s.393 (${label})` : old);
  let rule: TdsRule;
  switch (nature) {
    case "contractor":
      rule = { nature, section: sec("194C", "contractors"), rate: kind === "individual" ? 1 : 2, single: 30000, yearly: 100000 };
      break;
    case "professional":
      rule = { nature, section: sec("194J", "professional fees"), rate: 10, yearly: 50000 };
      break;
    case "technical":
      rule = { nature, section: sec("194J", "technical services"), rate: 2, yearly: 50000 };
      break;
    case "rent-building":
      rule = { nature, section: sec("194-I", "rent"), rate: 10, monthly: 50000 };
      break;
    case "rent-plant":
      rule = { nature, section: sec("194-I", "rent of machinery"), rate: 2, monthly: 50000 };
      break;
  }
  if (!hasPan) rule = { ...rule, rate: Math.max(20, rule.rate) };
  return rule;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const gross = (t: TdsEntry) => round2((Number(t.amount) || 0) + (Number(t.tdsAmount) || 0));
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
 * Should TDS be deducted from a bill of `bill` (before TDS) to `vendor` on
 * `date`? `others` are the year's other payments (all vendors; filtered here).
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
  const rule = tdsRule(vendor.nature, vendor.kind, PAN_PATTERN.test((vendor.pan || "").toUpperCase()), yearStart);
  const mine = others.filter(
    (t) => t.transactionType === "expense" && t.vendorId === vendor.id && t.id !== excludeId && t.date <= date,
  );
  const paidBefore = round2(mine.reduce((s, t) => s + gross(t), 0));
  if (!rule) return { rule, applies: false, amount: 0, reason: "No TDS for this kind of payment.", paidBefore };
  if (rule.monthly) {
    const month = mine.filter((t) => monthKey(t.date) === monthKey(date)).reduce((s, t) => s + gross(t), 0);
    if (month + bill > rule.monthly) {
      return {
        rule,
        applies: true,
        amount: Math.round((bill * rule.rate) / 100),
        reason: `Rent for the month comes to more than ₹${rule.monthly.toLocaleString("en-IN")}: ${rule.rate}% under ${rule.section}.`,
        paidBefore,
      };
    }
    return { rule, applies: false, amount: 0, reason: `Rent up to ₹${rule.monthly.toLocaleString("en-IN")} a month needs no TDS.`, paidBefore };
  }
  const total = paidBefore + bill;
  const overSingle = rule.single !== undefined && bill > rule.single;
  const overYear = rule.yearly !== undefined && total > rule.yearly;
  if (!overSingle && !overYear) {
    return {
      rule,
      applies: false,
      amount: 0,
      reason: `No TDS yet: ${rule.single ? `this bill is within ₹${rule.single.toLocaleString("en-IN")} and ` : ""}the year's payments (₹${total.toLocaleString("en-IN")}) are within ₹${(rule.yearly || 0).toLocaleString("en-IN")}.`,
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
      ? `The year's payments to ${vendor.name} come to ₹${total.toLocaleString("en-IN")}, over ₹${(rule.yearly || 0).toLocaleString("en-IN")}: ${rule.rate}% on the whole amount under ${rule.section}${deductedBefore ? `, less ₹${deductedBefore.toLocaleString("en-IN")} already deducted` : ""}.`
      : `One bill over ₹${(rule.single || 0).toLocaleString("en-IN")}: ${rule.rate}% under ${rule.section}.`,
    paidBefore,
  };
}

/** One month's bill in an expense added for several months at once. */
export interface SeriesBill {
  key: string;
  date: number;
  /** Before TDS. */
  bill: number;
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
      const advice = adviseTds(vendor, b.bill, b.date, entered, yearStart);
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
  /** 1.5% a month or part, on amounts paid late or still unpaid (to `asOf`). */
  interest: number;
}

/**
 * TDS deducted and paid, month by month. `paidHeads` are the expense heads
 * that record payment of TDS to the government.
 */
export function tdsMonths(entries: TdsEntry[], asOf: number, paidHeads = ["TDS Paid"]): TdsMonth[] {
  const deductions = entries
    .filter((t) => t.transactionType === "expense" && (Number(t.tdsAmount) || 0) > 0)
    .map((t) => ({ date: t.date, left: round2(Number(t.tdsAmount) || 0) }))
    .sort((a, b) => a.date - b.date);
  const payments = entries
    .filter((t) => t.transactionType === "expense" && paidHeads.includes(t.expenseType || ""))
    .map((t) => ({ date: t.date, left: round2(Number(t.amount) || 0) }))
    .sort((a, b) => a.date - b.date);

  const months = new Map<string, TdsMonth>();
  const monthOf = (date: number) => {
    const key = monthKey(date);
    let m = months.get(key);
    if (!m) {
      const d = new Date(date);
      m = {
        key,
        month: new Date(d.getFullYear(), d.getMonth(), 1).getTime(),
        deducted: 0,
        dueDate: tdsDueDate(date),
        paid: 0,
        paidOn: null,
        status: "nil",
        interest: 0,
      };
      months.set(key, m);
    }
    return m;
  };

  // Oldest deduction is settled by the oldest payment.
  let p = 0;
  deductions.forEach((d) => {
    const m = monthOf(d.date);
    m.deducted = round2(m.deducted + d.left);
    let late = false;
    while (d.left > 0.004 && p < payments.length) {
      const pay = payments[p];
      const used = Math.min(pay.left, d.left);
      pay.left = round2(pay.left - used);
      d.left = round2(d.left - used);
      m.paid = round2(m.paid + used);
      m.paidOn = Math.max(m.paidOn || 0, pay.date);
      if (pay.date > m.dueDate) {
        late = true;
        m.interest += (used * 1.5 * monthsOrPart(d.date, pay.date)) / 100;
      }
      if (pay.left <= 0.004) p++;
    }
    if (d.left > 0.004 && asOf > m.dueDate) {
      m.interest += (d.left * 1.5 * monthsOrPart(d.date, asOf)) / 100;
    }
    if (late) m.status = "late";
  });
  months.forEach((m) => {
    m.interest = Math.round(m.interest);
    if (m.deducted <= 0) m.status = "nil";
    else if (m.paid + 0.004 < m.deducted) m.status = m.paid > 0 ? "part" : "unpaid";
    else if (m.status !== "late") m.status = "on-time";
  });
  return Array.from(months.values()).sort((a, b) => a.month - b.month);
}

/** Quarterly TDS statement (Form 26Q) due dates of a financial year. */
export function returnDueDates(yearStart: number): Array<{ quarter: string; due: number }> {
  const y = new Date(yearStart).getFullYear();
  return [
    { quarter: "Apr–Jun", due: new Date(y, 6, 31).getTime() },
    { quarter: "Jul–Sep", due: new Date(y, 9, 31).getTime() },
    { quarter: "Oct–Dec", due: new Date(y + 1, 0, 31).getTime() },
    { quarter: "Jan–Mar", due: new Date(y + 1, 4, 31).getTime() },
  ];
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
    const rule = tdsRule(vendor.nature, vendor.kind, PAN_PATTERN.test((vendor.pan || "").toUpperCase()), yearStart);
    const totalGross = round2(mine.reduce((s, t) => s + gross(t), 0));
    const deducted = round2(mine.reduce((s, t) => s + (Number(t.tdsAmount) || 0), 0));
    let expected = 0;
    if (rule) {
      if (rule.monthly) {
        const byMonth = new Map<string, number>();
        mine.forEach((t) => byMonth.set(monthKey(t.date), (byMonth.get(monthKey(t.date)) || 0) + gross(t)));
        byMonth.forEach((v) => {
          if (v > (rule.monthly || 0)) expected += (v * rule.rate) / 100;
        });
      } else if (rule.yearly !== undefined && totalGross > rule.yearly) {
        expected = (totalGross * rule.rate) / 100;
      } else if (rule.single !== undefined) {
        mine.forEach((t) => {
          if (gross(t) > (rule.single || 0)) expected += (gross(t) * rule.rate) / 100;
        });
      }
    }
    return { vendor, payments: mine.length, gross: totalGross, deducted, expected: Math.round(expected), rule };
  });
}
