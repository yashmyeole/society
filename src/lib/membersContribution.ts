/**
 * How the money received from members becomes the year's income from them,
 * the way housing societies' auditors print it (M.C. + C.D. − P.D.: members'
 * contribution, add current dues, less previous dues) and the text books
 * work out the subscriptions of a club:
 *
 *     Received from members
 *     Previous year's dues received
 *   + Dues on the last day
 *   + Paid in advance last year, for this one
 *   − Dues on the first day
 *   − Paid in advance for next year
 *   = what this year was charged
 *
 * Last year's dues were last year's income already, so what comes in of them
 * is shown here and taken off again; it never makes this year's income more.
 */
import type { AccountsResult } from "@/lib/accounts";
import type { MemberStatement } from "@/lib/memberDues";
import { isDuesInOneAmount } from "@/lib/previousDues";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const some = (n: number) => Math.abs(n) > 0.004;

/** Last year's dues, and what became of them. */
export interface EarlierDues {
  opening: number;
  received: number;
  writtenOff: number;
  /** Still owed. */
  left: number;
}

/**
 * Last year's dues in the members' own ledgers. A payment clears the oldest
 * dues first (as duesByHead has it); dues handed over with a flat stay last
 * year's in the buyer's ledger. `wholeYear`: a finished year, otherwise as on
 * today.
 */
export function earlierDues(statements: Iterable<MemberStatement>, wholeYear: boolean): EarlierDues {
  const all = Array.from(statements);
  const byMember = new Map(all.flatMap((s) => (s.member?.id ? [[s.member.id, s] as const] : [])));
  type Walk = Omit<EarlierDues, "opening"> & { handedOver: number };
  const done = new Map<MemberStatement, Walk>();

  const walk = (s: MemberStatement, depth = 0): Walk => {
    const known = done.get(s);
    if (known) return known;
    const w: Walk = { received: 0, writtenOff: 0, left: Math.max(s.openingDue, 0), handedOver: 0 };
    /** Paid beyond last year's dues: for this year. */
    let beyond = 0;
    s.rows.forEach((row) => {
      if (!wholeYear && row.upcoming) return;
      if (row.kind === "payment" || row.kind === "write-off") {
        const part = Math.min(row.credit, w.left);
        w[row.kind === "payment" ? "received" : "writtenOff"] += part;
        w.left -= part;
        beyond += row.credit - part;
      } else if (row.kind === "reversal" || row.kind === "refund") {
        // A returned cheque takes back what was paid last.
        const back = Math.min(Math.max(row.debit - beyond, 0), w.received);
        beyond = Math.max(beyond - row.debit, 0);
        w.received -= back;
        w.left += back;
      } else if (row.kind === "transfer-in" && row.debit > 0) {
        const seller = depth < 6 ? byMember.get(s.transferredIn?.fromMemberId || "") : undefined;
        w.left += seller ? Math.min(walk(seller, depth + 1).handedOver, row.debit) : 0;
      } else if (row.kind === "transfer-out" && row.credit > 0) {
        w.handedOver = w.left;
        w.left = 0;
      }
    });
    done.set(s, w);
    return w;
  };

  const total: EarlierDues = { opening: 0, received: 0, writtenOff: 0, left: 0 };
  all.forEach((s) => {
    const w = walk(s);
    total.opening += Math.max(s.openingDue, 0);
    total.received += w.received;
    total.writtenOff += w.writtenOff;
    total.left += w.left;
  });
  return { opening: round2(total.opening), received: round2(total.received), writtenOff: round2(total.writtenOff), left: round2(total.left) };
}

/** The same for dues that last year's balance sheet has as one amount (previousDues.ts). */
export function duesInOneAmount(accounts: AccountsResult): EarlierDues & {
  accounts: string[];
  name: string;
  /** Other changes, from adjustments: + owed, − taken off. */
  adjusted: number;
} {
  const rows = Array.from(accounts.balances.values()).filter((r) => isDuesInOneAmount(r.info) && (r.opening || r.debit || r.credit));
  const ids = rows.map((r) => r.info.id);
  const opening = round2(rows.reduce((s, r) => s + r.opening, 0));
  const left = round2(rows.reduce((s, r) => s + r.closing, 0));
  const received = round2(
    accounts.postings
      .filter((p) => p.source === "entry")
      .reduce((s, p) => p.lines.reduce((x, l) => (ids.includes(l.account) ? x - l.amount : x), s), 0),
  );
  return { accounts: ids, name: rows[0]?.info.name || "", opening, received, writtenOff: 0, left, adjusted: round2(left - opening + received) };
}

export interface ContributionFigures {
  /** All that members paid in the year, less cheques returned and advances refunded. */
  received: number;
  /** Last year's dues within it. */
  earlier: number;
  openingDues: number;
  closingDues: number;
  openingAdvances: number;
  closingAdvances: number;
  writtenOff: number;
  /** Member entries in no member's ledger: − receipts, + debits. */
  unlinked?: number;
  /** Dues and advances that came with a flat, when only some members are looked at. */
  moved?: number;
  /** Adjustments to the members' accounts: + owed. */
  adjusted?: number;
}

export interface WorkingLine {
  /** With "Add:" or "Less:" where it isn't money received. */
  label: string;
  /** + adds to the income, − takes off. */
  amount: number;
}

/** "Add: …" or "Less: …", by the sign. */
export const signedLine = (label: string, amount: number): WorkingLine => ({ label: `${amount < 0 ? "Less" : "Add"}: ${label}`, amount });

/** The lines from the money received to what was charged; those that are nil are left out. */
export function contributionLines(f: ContributionFigures, firstDay: string, lastDay: string): WorkingLine[] {
  const lines: WorkingLine[] = [
    { label: "Received from members", amount: round2(f.received - f.earlier) },
    { label: "Previous year's dues received", amount: f.earlier },
    signedLine(`Dues on ${lastDay}`, f.closingDues),
    signedLine("Paid in advance last year", f.openingAdvances),
    signedLine(`Dues on ${firstDay}`, -f.openingDues),
    signedLine("Paid in advance for next year", -f.closingAdvances),
    signedLine("Dues written off, which nobody paid", f.writtenOff),
    signedLine(`${(f.unlinked || 0) < 0 ? "Receipts" : "Debits"} not linked to a member`, f.unlinked || 0),
    signedLine("Dues and advances taken over with a flat", -(f.moved || 0)),
    signedLine("Adjustments", -(f.adjusted || 0)),
  ];
  return lines.map((l) => ({ ...l, amount: round2(l.amount) })).filter((l) => some(l.amount));
}

export interface Contribution {
  figures: ContributionFigures;
  /** What the members were charged for the year … */
  charged: number;
  /** … and to which accounts: income, or a fund. */
  to: Map<string, number>;
  /** Something was owed or paid ahead at either end, so what came in isn't what was charged. */
  differs: boolean;
}

/** The members' side of a year, from its books; the lines always add up to what was charged. */
export function membersContribution(accounts: AccountsResult, statements: Map<string, MemberStatement>): Contribution {
  const lump = duesInOneAmount(accounts);
  const own = earlierDues(statements.values(), accounts.yearOver);
  const theirs = new Set(["members", ...lump.accounts]);
  const to = new Map<string, number>();
  let received = 0;
  let writtenOff = 0;
  let adjusted = 0;
  let charged = 0;
  accounts.postings.forEach((p) => {
    const change = p.lines.reduce((s, l) => (theirs.has(l.account) ? s + l.amount : s), 0);
    if (p.source === "charge") {
      charged += change;
      to.set(p.ref, round2((to.get(p.ref) || 0) + change));
    } else if (p.source === "entry") received -= change;
    else if (p.source === "write-off") writtenOff -= change;
    else adjusted += change;
  });
  let openingAdvances = 0;
  statements.forEach((s) => (openingAdvances += Math.max(-s.openingDue, 0)));
  const figures: ContributionFigures = {
    received: round2(received),
    earlier: round2(own.received + lump.received),
    openingDues: round2(own.opening + lump.opening),
    closingDues: round2(accounts.members.dues + lump.left),
    openingAdvances: round2(openingAdvances),
    closingAdvances: accounts.members.advances,
    writtenOff: round2(writtenOff),
    unlinked: accounts.members.unlinked,
    adjusted: round2(adjusted),
  };
  return {
    figures,
    charged: round2(charged),
    to,
    differs: [figures.openingDues, figures.closingDues, figures.openingAdvances, figures.closingAdvances].some(some),
  };
}
