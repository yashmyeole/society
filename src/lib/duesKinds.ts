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
import {
  type DemandHead,
  DUES_INCOME_TYPES,
  INTEREST_HEAD_ID,
  INTEREST_HEAD_NAME,
  type MemberStatement,
  type StatementRow,
  paidViaForPurpose,
  returnedPayments,
} from "@/lib/memberDues";
import { PREVIOUS_DUES_HEAD } from "@/lib/transactionHeads";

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

/** "Interest on dues", "Interest on arrears": it never earns interest itself. */
export const isInterestKind = (name: string | null | undefined): boolean => /\binterest\b/.test(duesKind(name));

/** As a line of the balance sheet: "Maintenance" → "Maintenance dues". */
export const duesName = (name: string): string => (SAYS_DUES.test(name) ? name.trim() : `${name.trim()} dues`);

/** Heads that say what the money was for. */
const isOwnHead = (head: string | undefined): head is string => !!head && head !== PREVIOUS_DUES_HEAD && !DUES_INCOME_TYPES.includes(head);

/** The usual head for dues of that name, also when it is shorter ("Conveyance", "Transfer dues"). */
const usualHead = (name: string): string | undefined => [paidViaForPurpose(name), paidViaForPurpose(duesKind(name))].find(isOwnHead);

/**
 * The income heads of their own that dues of last year are paid under: the one
 * of this year's charge of that kind, the usual head for it ("Conveyance Deed
 * Contribution"), and those of that name, or with the same usual head, among
 * the heads money came in under (`used`: "Conveyance"). None: they are paid
 * under a general head only.
 */
export function ownHeadsOfKind(name: string, charges: Array<{ name: string; incomeHead?: string }>, used: Iterable<string>): string[] {
  const kind = duesKind(name);
  if (!kind) return [];
  const usual = usualHead(name);
  const heads = [charges.find((c) => duesKind(c.name) === kind)?.incomeHead, usual, ...Array.from(used).filter((head) => duesKind(head) === kind || (usual && usualHead(head) === usual))];
  return Array.from(new Set(heads.filter(isOwnHead)));
}

/**
 * The heads of their own under which members pay what they started the year
 * owing: head → the kind of dues, and how many members started with it.
 */
export function headsOfOpeningDues(
  records: Iterable<{ openingDue?: number | null; openingParts?: DuesPart[] | Record<string, DuesPart> | null } | null | undefined>,
  charges: Array<{ name: string; incomeHead?: string }>,
  used: Iterable<string>,
): Map<string, { name: string; members: number }> {
  const heads = new Set(used);
  const out = new Map<string, { name: string; members: number }>();
  for (const record of records) {
    const own = openingParts(record?.openingParts, Number(record?.openingDue) || 0).flatMap((p) =>
      isInterestKind(p.name) ? [] : ownHeadsOfKind(p.name, charges, heads).map((head) => [head, p.name] as const),
    );
    new Map(own).forEach((name, head) => out.set(head, { name: out.get(head)?.name || name, members: (out.get(head)?.members || 0) + 1 }));
  }
  return out;
}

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

/**
 * What an opening balance is made of, and how much of it is interest. The
 * interest kept with the balance (openingInterest) counts; the kinds follow it
 * where they say another amount. Without it, a kind that is interest says it.
 */
export function openingSplit(
  saved: { openingInterest?: number | null; openingParts?: DuesPart[] | Record<string, DuesPart> | null } | null | undefined,
  openingDue: number,
): { parts: DuesPart[]; interest: number } {
  const parts = openingParts(saved?.openingParts, openingDue);
  if (!(openingDue > 0)) return { parts, interest: 0 };
  const said = round2(parts.reduce((s, p) => (isInterestKind(p.name) ? s + p.amount : s), 0));
  if (typeof saved?.openingInterest !== "number") return { parts, interest: said };
  const interest = round2(Math.min(Math.max(saved.openingInterest, 0), openingDue));
  if (Math.abs(said - interest) < 0.01) return { parts, interest };
  const rest = parts.filter((p) => !isInterestKind(p.name)).map((p) => ({ ...p }));
  // The bills make up the rest: what they were too much comes off the oldest, what was missing is added to the last.
  let over = round2(rest.reduce((s, p) => s + p.amount, 0) - (openingDue - interest));
  if (over < 0 || !rest.length) {
    if (!rest.length) rest.push({ name: "", amount: 0 });
    rest[rest.length - 1].amount = round2(rest[rest.length - 1].amount - over);
    over = 0;
  }
  rest.forEach((p) => {
    const off = Math.min(p.amount, over);
    p.amount = round2(p.amount - off);
    over = round2(over - off);
  });
  const name = parts.find((p) => isInterestKind(p.name))?.name || INTEREST_HEAD_NAME;
  return { parts: [...rest, { name, amount: interest }].filter((p) => p.amount > 0), interest };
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
  /** Interest, not a bill. */
  interest?: boolean;
  /** When it was charged; null: before the year. */
  date: number | null;
  /** Came with the flat. */
  takenOver?: boolean;
}

/** Order of the entries of one day, as the interest is worked out (memberDues.ts): a month's interest comes after the day's payments. */
const rankOf = (row: StatementRow): number =>
  row.kind === "transfer-in"
    ? 0
    : row.headId === INTEREST_HEAD_ID
      ? 4
      : { demand: 1, reversal: 2, refund: 2, payment: 3, "write-off": 5, "transfer-out": 6 }[row.kind];

/**
 * What a member's charges leave unpaid. This is the one place that says what
 * a payment was for; the total is always the balance of the ledger.
 *
 * - Bills or interest first: as the society has set it for the year, payment
 *   by payment, the way the interest itself is worked out.
 * - Of the bills, those with an income head of their own ("Conveyance Deed")
 *   are settled first by the receipts under that head, then the arrears that
 *   don't say what they are for. What is left over, and every receipt under
 *   the general heads, goes to the oldest bill first;
 *   bills of one date in the order of the heads.
 * - A returned cheque or a refund takes back what had been paid; it is never
 *   a new bill.
 *
 * `oldestFirst`: everything by date alone, as it was before; a year locked
 * then stays as it was printed.
 */
export function unpaidOf(
  s: MemberStatement,
  {
    counts,
    sellerLots,
    whenSold = false,
    oldestFirst = false,
  }: {
    /** The rows to look at; all of them when left out. */
    counts?: (row: StatementRow) => boolean;
    /** What the seller left unpaid when the flat was handed over. */
    sellerLots?: () => DuesLot[];
    /** As it stood when the flat was handed over, for the buyer. */
    whenSold?: boolean;
    oldestFirst?: boolean;
  } = {},
): DuesLot[] {
  const lots: DuesLot[] = [];
  let rows = counts ? s.rows.filter(counts) : s.rows;
  if (whenSold) {
    const handedOver = rows.findIndex((r) => r.kind === "transfer-out");
    // Before, what the seller paid or got back after the sale counted as well.
    if (handedOver >= 0) rows = oldestFirst ? rows.filter((r) => r.kind !== "transfer-out") : rows.slice(0, handedOver);
  }
  const returned = returnedPayments(rows);
  rows = rows.filter((r) => !returned.has(r.key)).sort((a, b) => (a.date ?? -Infinity) - (b.date ?? -Infinity) || rankOf(a) - rankOf(b) || 0);

  let bills = 0;
  let interest = 0;
  let advance = 0;
  const owe = (amount: number, isInterest = false) => {
    const used = Math.min(advance, amount);
    advance = round2(advance - used);
    if (isInterest) interest = round2(interest + amount - used);
    else bills = round2(bills + amount - used);
  };
  const add = (lot: DuesLot) => {
    if (!(lot.amount > 0)) return;
    lots.push(lot);
    owe(lot.amount, !!lot.interest && !oldestFirst);
  };
  const pay = (amount: number, forInterest = 0) => {
    const first = Math.min(interest, forInterest);
    interest = round2(interest - first);
    let left = round2(amount - first);
    const onInterest = () => {
      const used = Math.min(interest, left);
      interest = round2(interest - used);
      left = round2(left - used);
    };
    if (s.interestFirst) onInterest();
    const used = Math.min(bills, left);
    bills = round2(bills - used);
    left = round2(left - used);
    onInterest();
    advance = round2(advance + left);
  };

  /** Charges with an income head of their own. */
  const ownHeads = new Map<string, string>();
  (s.charges || []).forEach((c) => {
    if (!c.incomeHead || DUES_INCOME_TYPES.includes(c.incomeHead)) return;
    ownHeads.set(c.headId, c.incomeHead);
  });
  /** Received under a charge's own head and not taken back. */
  const received = new Map<string, number>();
  const receive = (incomeHead: string | undefined, amount: number) => incomeHead && received.set(incomeHead, round2((received.get(incomeHead) || 0) + amount));
  let takenBack: number | null = null;

  if (s.openingDue > 0) {
    (s.openingParts?.length ? s.openingParts : [{ name: "", amount: s.openingDue }]).forEach((p) =>
      add({
        headId: EARLIER_DUES,
        ...(p.name ? { name: p.name } : {}),
        amount: p.amount,
        before: true,
        ...(isInterestKind(p.name) ? { interest: true } : {}),
        date: null,
      }),
    );
  } else pay(-s.openingDue);
  rows.forEach((row) => {
    if (row.kind === "demand") {
      add({ headId: row.headId || EARLIER_DUES, amount: row.debit, before: false, ...(row.headId === INTEREST_HEAD_ID ? { interest: true } : {}), date: row.date });
    } else if (row.kind === "transfer-in" && row.debit > 0) {
      // Arrears taken over with the flat: the seller's unpaid charges, when they add up to it.
      const theirs = sellerLots?.() || [];
      const explained = Math.abs(theirs.reduce((sum, lot) => sum + lot.amount, 0) - row.debit) < 0.01;
      const part = oldestFirst ? 0 : Math.min(s.transferredIn?.interest || 0, row.debit);
      (explained
        ? theirs
        : [
            { headId: TAKEN_OVER_DUES, amount: round2(row.debit - part), before: false, date: row.date },
            { headId: INTEREST_HEAD_ID, amount: part, before: false, interest: true, date: row.date },
          ]
      ).forEach((lot) => add({ ...lot, takenOver: true }));
    } else {
      if (row.debit > 0) {
        owe(row.debit);
        receive(row.incomeHead, -row.debit);
        takenBack = row.date;
      }
      if (row.credit > 0) {
        // Interest that was let off comes off the interest alone.
        const letOff = row.writeOff?.interestOnly && !oldestFirst ? Math.min(interest, row.credit) : 0;
        interest = round2(interest - letOff);
        const forInterest = oldestFirst ? 0 : row.forInterest || 0;
        pay(round2(row.credit - letOff), forInterest);
        if (row.kind === "payment") receive(row.incomeHead, round2(row.credit - forInterest));
      }
    }
  });

  const left = new Map(lots.map((lot) => [lot, lot.amount]));
  /** Takes at most `credit` off the lots, the oldest first, and says how much of it is left. */
  const settle = (these: DuesLot[], credit: number): number => {
    these.forEach((lot) => {
      const used = Math.min(left.get(lot) || 0, Math.max(credit, 0));
      left.set(lot, round2((left.get(lot) || 0) - used));
      credit = round2(credit - used);
    });
    return credit;
  };
  const total = (these: DuesLot[]) => round2(these.reduce((sum, lot) => sum + lot.amount, 0));
  const billed = oldestFirst ? lots : lots.filter((lot) => !lot.interest);
  let credit = round2(total(billed) - bills);
  if (!oldestFirst) {
    const headsOf = (lot: DuesLot) => (lot.name ? ownHeadsOfKind(lot.name, s.charges || [], received.keys()) : [ownHeads.get(lot.headId) || ""]);
    received.forEach((amount, incomeHead) => {
      // Dues of one kind that are paid under several heads: under any of them all of that kind is paid, this year's charge too.
      const heads = new Set([incomeHead, ...billed.filter((lot) => lot.name && headsOf(lot).includes(incomeHead)).flatMap(headsOf)]);
      const own = billed.filter((lot) => headsOf(lot).some((head) => heads.has(head)));
      const most = Math.min(Math.max(amount, 0), Math.max(credit, 0));
      const noKind = billed.filter((lot) => lot.headId === EARLIER_DUES && !lot.name);
      credit = round2(credit - most + settle(noKind, settle(own, most)));
    });
    settle(lots.filter((lot) => lot.interest), round2(total(lots.filter((lot) => lot.interest)) - interest));
  }
  settle(billed, credit);
  const unpaid = lots.flatMap((lot) => ((left.get(lot) || 0) > 0 ? [{ ...lot, amount: left.get(lot) || 0 }] : []));
  // More taken back than was ever paid; before, not among what the buyer took over.
  if (credit < -0.004 && !(whenSold && oldestFirst)) unpaid.push({ headId: EARLIER_DUES, amount: -credit, before: true, date: takenBack });
  return unpaid;
}

/** The interest within what is left unpaid. */
export const interestIn = (lots: DuesLot[]): number => round2(lots.reduce((s, lot) => (lot.interest ? s + lot.amount : s), 0));

/**
 * What each member still owes, by the charge it is for (unpaidOf). Members
 * who are in advance owe nothing.
 *
 * Arrears a buyer took over with a flat stay under the charges the seller
 * left unpaid: they are this year's maintenance as much as before the sale.
 *
 * `wholeYear`: a finished year (every row counts); otherwise as on today.
 * `asPrinted`: a year locked before the kinds followed the interest setting
 * stays as it was; the next year starts with the right ones.
 */
export function unpaidLots(statements: Iterable<MemberStatement>, wholeYear: boolean, asPrinted = true): Map<MemberStatement, DuesLot[]> {
  const all = Array.from(statements);
  const byMember = new Map(all.flatMap((s) => (s.member?.id ? [[s.member.id, s] as const] : [])));

  const unpaid = (s: MemberStatement, whenSold: boolean, depth = 0): DuesLot[] => {
    const seller = depth < 6 ? byMember.get(s.transferredIn?.fromMemberId || "") : undefined;
    return unpaidOf(s, {
      counts: wholeYear ? undefined : (row) => !row.upcoming,
      sellerLots: seller && (() => unpaid(seller, true, depth + 1)),
      whenSold,
      oldestFirst: asPrinted && s.duesOldestFirst,
    });
  };

  const out = new Map<MemberStatement, DuesLot[]>();
  for (const s of all) {
    const closing = wholeYear ? s.closingDue : s.dueAsOfToday;
    if (!(closing > 0.004)) continue;
    const lots = unpaid(s, false);
    const rest = round2(closing - lots.reduce((sum, lot) => sum + lot.amount, 0));
    if (Math.abs(rest) > 0.004) lots.push({ headId: EARLIER_DUES, amount: rest, before: true, date: null });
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
  // The bills first, as the balance sheet has them.
  const parts = Array.from(totals.values()).sort((a, b) => Number(isInterestKind(a.name)) - Number(isInterestKind(b.name)));
  return parts.some((p) => p.name) && parts.every((p) => p.amount > 0) ? parts : [];
}
