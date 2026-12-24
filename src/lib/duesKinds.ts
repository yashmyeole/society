/**
 * What members' dues are for: maintenance, a repair fund, a shed … Auditors
 * print each kind on a line of its own, last year's figure beside this
 * year's, and a member can owe several.
 *
 * This year's kinds are the charges (demands). Last year's are named where
 * its dues are entered:
 *   - as one amount each, items of the society's own under "Members' dues"
 *     ("Maintenance dues");
 *   - member by member, in the parts of a member's opening balance
 *     (memberDues/{id}/openingParts), which "Bring forward" fills in from
 *     last year's unpaid charges.
 * They are told apart by name, so "Maintenance", "Maintenance dues" and the
 * charge "Maintenance" are one line.
 */
import { type DemandHead, INTEREST_HEAD_ID, INTEREST_HEAD_NAME, type MemberStatement } from "@/lib/memberDues";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

/** financialYears/{id}/memberDues/{memberId}/openingParts: an empty name when it isn't known what the part is for. */
export interface DuesPart {
  name: string;
  amount: number;
}

/** Kinds to choose from; any other can be written. */
export const READY_DUES = [
  "Maintenance",
  "Building repair fund",
  "Building repair fund, extra",
  "Sinking fund",
  "Repair fund",
  "Major repairs",
  "Painting",
  "Shed",
  "Lift",
  "Parking",
  "Water",
  "Property tax",
  "Non-occupancy charges",
  "Interest on dues",
];

const SAYS_DUES = /\b(dues?|arrears?|outstandings?|receivables?|pending|unpaid)\b/i;

/** The kind a name stands for; "" when it only says that members owe it ("Members' dues"). */
export const duesKind = (name: string | null | undefined): string =>
  (name || "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/\b(members?|dues?|arrears?|outstandings?|receivables?|pending|unpaid|balances?|charges?|contributions?|from|of|on|for|the)\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** As a line of the balance sheet: "Maintenance" → "Maintenance dues". */
export const duesName = (name: string): string => (SAYS_DUES.test(name) ? name.trim() : `${name.trim()} dues`);

/** The names to choose from for one kind: its own as it is written now, none of the kinds the others have. */
export const duesChoices = (names: string[], own: string, others: string[]): string[] => {
  const kind = duesKind(own);
  const taken = others.map(duesKind);
  const rest = names.filter((n) => (duesKind(n) === kind ? n === own || !own : !taken.includes(duesKind(n))));
  return !kind || rest.includes(own) || !names.some((n) => duesKind(n) === kind) ? rest : [own, ...rest];
};

/** The parts of an opening balance, when they are what it is made of; none when it was changed since. */
export function openingParts(parts: DuesPart[] | Record<string, DuesPart> | null | undefined, openingDue: number): DuesPart[] {
  const list = Object.values(parts || {})
    .map((p) => ({ name: String(p?.name || "").trim(), amount: round2(Number(p?.amount) || 0) }))
    .filter((p) => p.amount > 0);
  return openingDue > 0 && list.some((p) => p.name) && Math.abs(list.reduce((s, p) => s + p.amount, 0) - openingDue) < 0.01 ? list : [];
}

/** Dues that came from before the year, of no kind that is known, and dues no charge of the year explains. */
export const EARLIER_DUES = "earlier";
/** Arrears taken over with a flat that the seller's own charges don't account for. */
export const TAKEN_OVER_DUES = "takenOver";

export interface DuesLot {
  /** Demand head, INTEREST_HEAD_ID, EARLIER_DUES or TAKEN_OVER_DUES. */
  headId: string;
  /** The kind, for dues from before the year that say so. */
  name?: string;
  amount: number;
  /** Owed since before the year. */
  before: boolean;
}

/**
 * What each member still owes, by the charge it is for. Money received
 * settles the oldest charges first, and charges of one date in the order of
 * the heads (the rule the list of pending dues follows). Members who are in
 * advance owe nothing.
 *
 * Arrears a buyer took over with a flat stay under the charges the seller
 * left unpaid: they are this year's maintenance as much as before the sale.
 *
 * `wholeYear`: a finished year (every row counts); otherwise as on today.
 */
export function unpaidLots(statements: Iterable<MemberStatement>, wholeYear: boolean): Map<MemberStatement, DuesLot[]> {
  const all = Array.from(statements);
  const byMember = new Map(all.flatMap((s) => (s.member?.id ? [[s.member.id, s] as const] : [])));

  /**
   * What a member's charges leave unpaid, the oldest settled first.
   * `whenSold`: as it stood when the flat was handed over, for the buyer.
   */
  const unpaid = (s: MemberStatement, whenSold: boolean, depth = 0): DuesLot[] => {
    const lots: DuesLot[] = [];
    let credit = 0;
    if (s.openingDue > 0) {
      const parts = s.openingParts?.length ? s.openingParts : [{ name: "", amount: s.openingDue }];
      parts.forEach((p) => lots.push({ headId: EARLIER_DUES, ...(p.name ? { name: p.name } : {}), amount: p.amount, before: true }));
    } else credit -= s.openingDue;
    s.rows.forEach((row) => {
      if (!wholeYear && row.upcoming) return;
      if (whenSold && row.kind === "transfer-out") return;
      if (row.kind === "demand") {
        if (row.debit > 0) lots.push({ headId: row.headId || EARLIER_DUES, amount: row.debit, before: false });
      } else if (row.kind === "transfer-in" && row.debit > 0) {
        // Arrears taken over with the flat: the seller's unpaid charges, when they add up to it.
        const seller = depth < 6 ? byMember.get(s.transferredIn?.fromMemberId || "") : undefined;
        const theirs = seller ? unpaid(seller, true, depth + 1) : [];
        const explained = Math.abs(theirs.reduce((sum, lot) => sum + lot.amount, 0) - row.debit) < 0.01;
        lots.push(...(explained ? theirs : [{ headId: TAKEN_OVER_DUES, amount: row.debit, before: false }]));
      } else {
        // A returned cheque or a refund takes back what had been paid.
        credit -= row.debit;
      }
      credit += row.credit;
    });
    return lots.flatMap((lot) => {
      const paid = Math.min(lot.amount, Math.max(credit, 0));
      credit = round2(credit - paid);
      const left = round2(lot.amount - paid);
      return left > 0 ? [{ ...lot, amount: left }] : [];
    });
  };

  const out = new Map<MemberStatement, DuesLot[]>();
  for (const s of all) {
    const closing = wholeYear ? s.closingDue : s.dueAsOfToday;
    if (!(closing > 0.004)) continue;
    const lots = unpaid(s, false);
    // Whatever the charges don't explain (more taken back than was paid).
    const rest = round2(closing - lots.reduce((sum, lot) => sum + lot.amount, 0));
    if (Math.abs(rest) > 0.004) lots.push({ headId: EARLIER_DUES, amount: rest, before: true });
    out.set(s, lots);
  }
  return out;
}

export interface NamedKind {
  /** The charge it is, or its own kind; EARLIER_DUES when it isn't known. */
  key: string;
  name: string;
}

/** Puts a name to each lot, and dues of last year under this year's charge of the same kind. */
export function kindsOfDues(demands: DemandHead[]) {
  const byKind = new Map<string, NamedKind>([[duesKind(INTEREST_HEAD_NAME), { key: INTEREST_HEAD_ID, name: INTEREST_HEAD_NAME }]]);
  [...demands].reverse().forEach((h) => duesKind(h.name) && byKind.set(duesKind(h.name), { key: h.id, name: h.name }));
  const names = new Map(demands.map((h) => [h.id, h.name]));
  const named = (name: string): NamedKind => {
    const kind = duesKind(name);
    return kind ? (byKind.get(kind) ?? { key: `kind:${kind}`, name }) : { key: EARLIER_DUES, name: "Earlier years" };
  };
  const ofLot = (lot: DuesLot): NamedKind => {
    if (lot.name) return named(lot.name);
    if (lot.headId === EARLIER_DUES) return { key: EARLIER_DUES, name: "Earlier years" };
    if (lot.headId === TAKEN_OVER_DUES) return { key: TAKEN_OVER_DUES, name: "Taken over with a flat" };
    if (lot.headId === INTEREST_HEAD_ID) return { key: INTEREST_HEAD_ID, name: INTEREST_HEAD_NAME };
    return { key: lot.headId, name: names.get(lot.headId) || "Other charges" };
  };
  /** Dues of before first, then in the order of the charges, last year's other kinds, interest last. */
  const order = [EARLIER_DUES, TAKEN_OVER_DUES, ...demands.map((h) => h.id)];
  const place = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length + (key === INTEREST_HEAD_ID ? 1 : 0));
  return { named, ofLot, compare: (a: NamedKind, b: NamedKind) => place(a.key) - place(b.key) };
}

/** What a member still owes, as the parts of next year's opening balance. */
export function partsOf(lots: DuesLot[] | undefined, demands: DemandHead[]): DuesPart[] {
  const { ofLot } = kindsOfDues(demands);
  const totals = new Map<string, DuesPart>();
  (lots || []).forEach((lot) => {
    const { key, name } = ofLot(lot);
    const known = key !== EARLIER_DUES && key !== TAKEN_OVER_DUES;
    const part = totals.get(known ? key : "") || { name: known ? name : "", amount: 0 };
    totals.set(known ? key : "", { ...part, amount: round2(part.amount + lot.amount) });
  });
  const parts = Array.from(totals.values());
  return parts.some((p) => p.name) && parts.every((p) => p.amount > 0) ? parts : [];
}
