/**
 * Every flat, month by month: what each member owed at the start of a month
 * (or of the year), was billed, paid, and owes at the end. It is the demand
 * register of the Audit Manual: arrears, demand, collection and balance.
 *
 * The rows of the members' accounts (memberDues.ts) are the only source, each
 * counted in the month it is dated in. So a month opens with what the month
 * before closed with, and the last balance is the one of the member's account.
 */
import { formatDate } from "@/lib/dateFormat";
import { formatMoney, monthName } from "@/lib/format";
import {
  type DuesMember,
  INTEREST_HEAD_ID,
  type MemberStatement,
  formatMemberLocation,
  getFinancialYearRange,
  membershipLabel,
  orderMembersByFlat,
} from "@/lib/memberDues";
import type { Paper } from "@/lib/paper";
import type { SocietyProfile } from "@/lib/society";
import type { ExcelCell, ExcelColumn, ExcelTable } from "@/lib/tableExcel";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;
const orNone = (n: number): number | null => (Math.abs(n) > 0.004 ? round2(n) : null);

export interface FlatsRegisterData {
  society: SocietyProfile;
  yearLabel: string;
  members: DuesMember[];
  statements: Map<string, MemberStatement>;
}

export interface FlatLine {
  memberId: string;
  flat: string;
  /** With "till Sep 2026" or "from Oct 2026" where the flat has a second line. */
  name: string;
  /** Owed when the period began; minus: paid in advance. */
  opening: number;
  /** Billed in the period, by charge. */
  charges: Record<string, number>;
  interest: number;
  /** What is to be paid: old dues, bills and interest. */
  total: number;
  /** Less the cheques that came back. */
  received: number;
  receipts: string[];
  /** Of an advance, by the society. */
  paidBack: number;
  /** Written off or let off. */
  waived: number;
  /** Taken over with the flat; minus: handed over. */
  moved: number;
  closing: number;
}

export interface FlatsRegister {
  society: SocietyProfile;
  /** "April 2026", or "FY 2026-2027" for the whole year. */
  label: string;
  from: number;
  /** The last moment counted: the period's end, or now while it is running. */
  to: number;
  /** The charges billed in the period. */
  heads: Array<{ id: string; name: string }>;
  lines: FlatLine[];
  /** Cheques came back, so "received" is less than the receipts. */
  returned: boolean;
  /** Bills for several months are counted in full, also their months still to come. */
  ahead: boolean;
}

/**
 * The register of one month (its first day), or of the whole year. While the
 * period is running it goes up to `now`. null: it hasn't begun, or the year's
 * dates can't be read.
 */
export function flatsRegister(data: FlatsRegisterData, month: number | "year", now: number): FlatsRegister | null {
  const range = getFinancialYearRange(data.yearLabel);
  const from = month === "year" ? range?.start : month;
  if (!range || from === undefined || from > now) return null;
  const next = month === "year" ? range.end : new Date(new Date(month).getFullYear(), new Date(month).getMonth() + 1, 1).getTime();
  const to = Math.min(next - 1, now);
  // An entry dated outside the year is in the member's account all the same: it goes with the first or the last month.
  const dayOf = (date: number | null) => Math.min(Math.max(date ?? range.start, range.start), range.end - 1);

  const names = new Map<string, string>();
  let returned = false;
  let ahead = false;
  const shown = orderMembersByFlat(data.members).flatMap((member) => {
    const statement = data.statements.get(member.id);
    if (!statement) return [];
    statement.charges.forEach((c) => c.headId !== INTEREST_HEAD_ID && names.set(c.headId, c.name));
    const line: FlatLine = {
      memberId: member.id, flat: formatMemberLocation(member), name: member.name, opening: statement.openingDue, charges: {},
      interest: 0, total: 0, received: 0, receipts: [], paidBack: 0, waived: 0, moved: 0, closing: 0,
    };
    /** By receipt number: what is written for it. */
    const numbers = new Map<string, string>();
    let entries = 0;
    statement.rows.forEach((row) => {
      const day = dayOf(row.date);
      if (day > to) return;
      const effect = row.debit - row.credit;
      if (row.monthParts?.some((part) => part.month > to)) ahead = true;
      if (day < from) {
        line.opening += effect;
        return;
      }
      entries += 1;
      if (row.kind === "demand" && row.headId === INTEREST_HEAD_ID) line.interest += effect;
      else if (row.kind === "demand") line.charges[row.headId || ""] = round2((line.charges[row.headId || ""] || 0) + effect);
      else if (row.kind === "refund") line.paidBack += effect;
      else if (row.kind === "write-off") line.waived -= effect;
      else if (row.kind === "transfer-in" || row.kind === "transfer-out") line.moved += effect;
      else {
        line.received -= effect;
        const number = row.receiptNumber?.trim();
        if (row.kind === "reversal") returned = true;
        if (number) numbers.set(number, row.kind === "reversal" ? `${number} (returned)` : numbers.get(number) || number);
      }
    });
    line.receipts = Array.from(numbers.values());
    (["opening", "interest", "received", "paidBack", "waived", "moved"] as const).forEach((key) => (line[key] = round2(line[key])));
    line.total = round2(line.opening + Object.values(line.charges).reduce((sum, n) => sum + n, 0) + line.interest);
    line.closing = round2(line.total - line.received + line.paidBack - line.waived + line.moved);
    const there = (member.joinDate ?? 0) <= to && (member.exitDate ?? Infinity) > from;
    return there || entries || line.opening || line.closing ? [{ member, line }] : [];
  });
  // A sold flat has a line for each member: from when till when.
  shown.forEach(({ member, line }) => {
    const period = line.flat && shown.some((other) => other.member !== member && other.line.flat === line.flat) ? membershipLabel(member) : "";
    if (period) line.name = `${member.name} (${period})`;
  });
  const lines = shown.map(({ line }) => line);
  return {
    society: data.society,
    label: month === "year" ? `FY ${data.yearLabel}` : monthName(month),
    from,
    to,
    heads: Array.from(names, ([id, name]) => ({ id, name })).filter((h) => lines.some((l) => h.id in l.charges)),
    lines,
    returned,
    ahead,
  };
}

/** More columns than this don't fit side by side on a page. */
const COLUMNS = 16;
const CHARGES = 6;

/** The register as a table, for the page, Word and Excel: one line for each flat, one column for each charge. */
export function registerTable(r: FlatsRegister): ExcelTable {
  const { lines, heads } = r;
  const sum = (of: (line: FlatLine) => number) => round2(lines.reduce((total, line) => total + of(line), 0));
  const some = (of: (line: FlatLine) => number) => lines.some((line) => Math.abs(of(line)) > 0.004);
  /** Wide enough in Word and Excel for lakhs, and for the longest word of the heading. */
  const widthOf = (header: string) => Math.max(13, ...header.split(/[\s-]/).map((word) => word.length + 5));
  const amount = (header: string, of: (line: FlatLine) => number, always = false) => ({ column: { header, width: widthOf(header), money: true } as ExcelColumn, of, always });

  const before = [amount("Old dues", (l) => l.opening)];
  const after = [
    ...(some((l) => l.interest) ? [amount("Interest", (l) => l.interest)] : []),
    amount("Total to pay", (l) => l.total, true),
    amount("Received", (l) => l.received),
    ...(some((l) => l.paidBack) ? [amount("Advance paid back", (l) => l.paidBack)] : []),
    ...(some((l) => l.waived) ? [amount("Written off", (l) => l.waived)] : []),
    ...(some((l) => l.moved) ? [amount("Moved with the flat", (l) => l.moved)] : []),
    amount("Balance", (l) => l.closing, true),
  ];
  // Flat, member and receipt number are the three columns without an amount.
  const most = Math.min(CHARGES, COLUMNS - 3 - before.length - after.length);
  const of = (id: string) => (l: FlatLine) => l.charges[id] || 0;
  const largest = [...heads].sort((a, b) => sum(of(b.id)) - sum(of(a.id))).slice(0, heads.length > most ? most - 1 : most);
  const own = heads.filter((h) => largest.includes(h));
  const rest = heads.filter((h) => !largest.includes(h));
  const amounts = [
    ...before,
    ...own.map((h) => amount(h.name, of(h.id))),
    ...(rest.length ? [amount("Other charges", (l) => rest.reduce((total, h) => total + of(h.id)(l), 0))] : []),
    ...after,
  ];
  const receipts = amounts.findIndex((a) => a.column.header === "Received") + 1;
  const row = (first: ExcelCell[], values: ExcelCell[], number: string) => [...first, ...values.slice(0, receipts), number, ...values.slice(receipts)];

  const owing = lines.filter((l) => l.closing > 0.004);
  const advance = lines.filter((l) => l.closing < -0.004);
  const members = (list: FlatLine[]) => `${list.length} member${list.length === 1 ? "" : "s"}`;
  const total = (list: FlatLine[]) => formatMoney(Math.abs(round2(list.reduce((s, l) => s + l.closing, 0))));
  return {
    sheet: r.label.replace(/^FY /, ""),
    title: [],
    landscape: true,
    columns: [
      { header: "Flat", width: 10, nowrap: true },
      { header: "Member", width: 20 },
      ...amounts.slice(0, receipts).map((a) => a.column),
      { header: "Receipt no.", width: 12 },
      ...amounts.slice(receipts).map((a) => a.column),
    ],
    // What there wasn't stays empty; "Total to pay" and "Balance" are said for everybody.
    rows: lines.map((l) => row([l.flat, l.name], amounts.map((a) => (a.always ? round2(a.of(l)) : orNone(a.of(l)))), l.receipts.join(", "))),
    footer: [row(["Total", members(lines)], amounts.map((a) => sum(a.of)), "")],
    notes: [
      `On ${formatDate(r.to)}, ${owing.length ? `${members(owing)} owed ${total(owing)}` : "nobody owed anything"}${advance.length ? ` and ${members(advance)} had paid ${total(advance)} in advance (shown with a minus)` : ""}.`,
      ...(rest.length ? [`Other charges: ${rest.map((h) => h.name).join(", ")}.`] : []),
      ...(r.returned ? ["Received: less the cheques that came back."] : []),
      ...(some((l) => l.moved) ? ["Moved with the flat: dues the buyer took over; minus: what the seller handed over."] : []),
      ...(r.ahead ? ["A bill for several months is counted in full from its first day, also for the months still to come."] : []),
    ],
  };
}

const TITLE = "Every flat: billed and received";
const period = (r: FlatsRegister) => `${r.label} (${formatDate(r.from)} to ${formatDate(r.to)}) · amounts in ₹`;

export const registerPaper = (r: FlatsRegister): Paper => ({
  society: r.society,
  title: TITLE,
  subtitle: period(r),
  landscape: true,
  lines: [{ kind: "table", table: registerTable(r) }],
});

/** For Excel: the same table with its title above it. */
export const registerSheet = (r: FlatsRegister): ExcelTable => ({ ...registerTable(r), title: [r.society.name || "Society", TITLE, period(r)] });
