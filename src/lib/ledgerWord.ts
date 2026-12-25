/**
 * Members' accounts as report tables for Word files (docx.ts): the same
 * columns as the Excel ledgers (ledgerExcel.ts), in plain words.
 */
import { formatDate } from "@/lib/dateFormat";
import { formatAmount } from "@/lib/format";
import {
  type DuesTransaction,
  type FlatStatement,
  type MemberStatement,
  balanceStatusLabel,
  flatOwnersLabel,
  formatDueBalance,
  formatMemberLocation,
  lastDayToCome,
  letOffWords,
  membershipLabel,
  monthYear,
  otherEntry,
} from "@/lib/memberDues";
import type { ExcelCell, ExcelTable } from "@/lib/tableExcel";

const status = (balance: number, paidUpTo?: number) => balanceStatusLabel(balance, paidUpTo);

/** Says what "Paid up to …" means, when an account has it. */
function paidUpToNote(rows: Array<{ paidUpTo?: number }>): string[] {
  const first = rows.find((r) => r.paidUpTo !== undefined)?.paidUpTo;
  return first === undefined
    ? []
    : [`“Paid up to ${monthYear(new Date(first))}”: every month till then is paid. The balance beside it is for the months still to come.`];
}

/** Money received and paid that isn't dues. */
const otherEntriesNote = (entries: Array<{ memberName?: string; transaction: DuesTransaction }>): string[] =>
  entries.length
    ? [
        `Other entries (not counted against dues): ${entries
          .map(({ memberName, transaction: t }) => {
            const { text, amount } = otherEntry(t);
            return `${formatDate(t.date)} ${memberName ? `${memberName}: ` : ""}${text} ${formatAmount(amount)}`;
          })
          .join("; ")}.`,
      ]
    : [];

/** In a year that isn't over, the closing balance has bills in it that nobody has to pay yet. */
const todayNote = (s: { hasUpcomingDemand: boolean; dueAsOfToday: number; todayPaidUpTo?: number }, now: number): string[] =>
  s.hasUpcomingDemand
    ? [`Balance today, ${formatDate(now)}: ${formatDueBalance(s.dueAsOfToday, s.todayPaidUpTo)}. The closing balance has the bills still to come this year.`]
    : [];

/** The column totals have a payment that was taken back in both columns; the list of all members' dues in neither. */
const takenBackNote = (s: { reversalTotal: number; demandTotal: number; netPaid: number }): string[] =>
  s.reversalTotal > 0
    ? [`${formatAmount(s.reversalTotal)} that came back or was refunded is in both columns. Without it: charged ${formatAmount(s.demandTotal)}, paid ${formatAmount(s.netPaid)}.`]
    : [];

const sentence = (words: string) => words[0].toUpperCase() + words.slice(1);

/** One member's account for the year: what was charged, what was paid. */
export function memberStatementTable(s: MemberStatement, societyName: string, yearLabel: string, now = Date.now()): ExcelTable {
  const location = formatMemberLocation(s.member);
  const period = membershipLabel(s.member);
  const rows: ExcelCell[][] = [["", "", "Opening balance brought forward", null, null, Math.abs(s.openingDue), status(s.openingDue)]];
  s.rows.forEach((r) =>
    rows.push([
      r.date === null ? "" : formatDate(r.date),
      r.receiptNumber || "",
      `${r.particulars}${r.upcoming ? " (upcoming)" : ""}`,
      r.debit || null,
      r.credit || null,
      Math.abs(r.balance),
      status(r.balance, r.paidUpTo),
    ]),
  );
  const charged = s.charges.filter((c) => c.demand > 0);
  const notes = [
    ...todayNote(s, now),
    ...paidUpToNote(s.rows),
    ...takenBackNote(s),
    ...(charged.length > 1 ? [`Charges: ${charged.map((c) => `${c.name} ${formatAmount(c.demand)}`).join(", ")}.`] : []),
    ...otherEntriesNote(s.otherEntries.map((transaction) => ({ transaction }))),
  ];
  return {
    sheet: location || s.member.name,
    title: [
      societyName,
      `Member's account – ${s.member.name}${location ? ` (${location})` : ""}`,
      `Financial year ${yearLabel}${period ? ` · Member ${period}` : ""}`,
    ],
    columns: [
      { header: "Date", width: 11 },
      { header: "Receipt no.", width: 10 },
      { header: "Details", width: 33 },
      { header: "Charged (₹)", money: true, width: 13 },
      { header: s.writtenOff > 0 ? `Paid / ${letOffWords([s])} (₹)` : "Paid (₹)", money: true, width: 13 },
      { header: "Balance (₹)", money: true, width: 13 },
      { header: "Status", width: 13 },
    ],
    rows,
    footer: [["", "", "Total for the year / closing balance", s.debitTotal, s.creditTotal, Math.abs(s.closingDue), status(s.closingDue, s.closingPaidUpTo)]],
    notes: notes.length ? notes : undefined,
  };
}

/**
 * The last columns of a list of dues. In a year that isn't over: what is due
 * today, and apart from it the closing balance with the bills still to come,
 * so that nobody who has paid everything looks like a defaulter.
 */
function closingColumns(lines: Array<Pick<MemberStatement, "closingDue" | "closingPaidUpTo" | "dueAsOfToday">>, yearLabel: string, now: number) {
  const lastDay = lastDayToCome(yearLabel, now);
  const sum = (pick: (l: (typeof lines)[number]) => number, sign: 1 | -1) => lines.reduce((s, l) => s + Math.max(sign * pick(l), 0), 0);
  const total = (sign: 1 | -1, word: string): ExcelCell[] => {
    const closing = sum((l) => l.closingDue, sign);
    return lastDay === null ? [closing, word] : [sum((l) => l.dueAsOfToday, sign), closing];
  };
  return {
    year: `Financial year ${yearLabel}${lastDay === null ? "" : `, as on ${formatDate(now)}`}`,
    columns:
      lastDay === null
        ? [
            { header: "Closing (₹)", money: true, width: 13 },
            { header: "Due / advance", width: 10 },
          ]
        : [
            { header: "Due today (₹) (- = advance)", money: true, width: 14 },
            { header: `On ${formatDate(lastDay)}, with bills to come (₹)`, money: true, width: 14 },
          ],
    cells: (l: (typeof lines)[number]): ExcelCell[] =>
      lastDay === null ? [Math.abs(l.closingDue), status(l.closingDue, l.closingPaidUpTo)] : [l.dueAsOfToday, l.closingDue],
    blank: lastDay === null ? [null, ""] : [null, null],
    due: total(1, "Due"),
    advance: total(-1, "Advance"),
  };
}

/** One line per member: opening, charged, paid, closing. */
export function duesSummaryTable(statements: MemberStatement[], societyName: string, yearLabel: string, now = Date.now()): ExcelTable {
  const closing = closingColumns(statements, yearLabel, now);
  const writtenOff = statements.reduce((sum, s) => sum + s.writtenOff, 0);
  let opening = 0;
  let demand = 0;
  let paid = 0;
  const rows = statements.map((s): ExcelCell[] => {
    opening += s.openingDue;
    demand += s.demandTotal;
    paid += s.netPaid;
    return [formatMemberLocation(s.member), s.member.name, s.openingDue, s.demandTotal, s.netPaid, ...(writtenOff ? [s.writtenOff || null] : []), ...closing.cells(s)];
  });
  return {
    sheet: "Summary",
    title: [societyName, "Members' dues – charged and paid", closing.year],
    columns: [
      { header: "Flat", width: 10 },
      { header: "Member", width: 26 },
      { header: "Opening (₹) (- = advance)", money: true, width: 14 },
      { header: "Charged (₹)", money: true, width: 13 },
      { header: "Paid (₹)", money: true, width: 13 },
      ...(writtenOff ? [{ header: `${sentence(letOffWords(statements))} (₹)`, money: true, width: 13 }] : []),
      ...closing.columns,
    ],
    rows,
    footer: [
      ["", "Total", opening, demand, paid, ...(writtenOff ? [writtenOff] : []), ...closing.blank],
      ["", "Still to be received (dues)", null, null, null, ...(writtenOff ? [null] : []), ...closing.due],
      ["", "Paid in advance", null, null, null, ...(writtenOff ? [null] : []), ...closing.advance],
    ],
  };
}

/** One flat for the year, every owner together, one running balance. */
export function flatStatementTable(flat: FlatStatement, societyName: string, yearLabel: string, now = Date.now()): ExcelTable {
  const rows: ExcelCell[][] = [["", "", "", "Opening balance brought forward", null, null, Math.abs(flat.openingDue), status(flat.openingDue)]];
  flat.rows.forEach((r) =>
    rows.push([
      r.date === null ? "" : formatDate(r.date),
      r.memberName,
      r.receiptNumber || "",
      `${r.particulars}${r.upcoming ? " (upcoming)" : ""}`,
      r.debit || null,
      r.credit || null,
      Math.abs(r.balance),
      status(r.balance, r.paidUpTo),
    ]),
  );
  const notes = [
    ...todayNote(flat, now),
    ...paidUpToNote(flat.rows),
    ...takenBackNote(flat),
    ...otherEntriesNote(flat.otherEntries.map((e) => (flat.owners.length > 1 ? e : { transaction: e.transaction }))),
  ];
  return {
    sheet: flat.location,
    title: [societyName, `Flat account – ${flat.location}`, `Financial year ${yearLabel} · ${flatOwnersLabel(flat)}`],
    columns: [
      { header: "Date", width: 11 },
      { header: "Member", width: 18 },
      { header: "Receipt no.", width: 10 },
      { header: "Details", width: 28 },
      { header: "Charged (₹)", money: true, width: 13 },
      { header: flat.writtenOff > 0 ? `Paid / ${letOffWords([flat])} (₹)` : "Paid (₹)", money: true, width: 13 },
      { header: "Balance (₹)", money: true, width: 13 },
      { header: "Status", width: 13 },
    ],
    rows,
    footer: [["", "", "", "Total for the year / closing balance", flat.debitTotal, flat.creditTotal, Math.abs(flat.closingDue), status(flat.closingDue, flat.closingPaidUpTo)]],
    notes: notes.length ? notes : undefined,
  };
}

/** One line per flat (owners of the year added together). */
export function flatSummaryTable(flats: FlatStatement[], societyName: string, yearLabel: string, now = Date.now()): ExcelTable {
  const closing = closingColumns(flats, yearLabel, now);
  const writtenOff = flats.reduce((sum, f) => sum + f.writtenOff, 0);
  let demand = 0;
  let paid = 0;
  const rows = flats.map((f): ExcelCell[] => {
    demand += f.demandTotal;
    paid += f.netPaid;
    return [f.location, flatOwnersLabel(f), f.openingDue, f.demandTotal, f.netPaid, ...(writtenOff ? [f.writtenOff || null] : []), ...closing.cells(f)];
  });
  return {
    sheet: "Summary",
    title: [societyName, "Flats' dues – charged and paid", closing.year],
    columns: [
      { header: "Flat", width: 10 },
      { header: "Owners", width: 26 },
      { header: "Opening (₹) (- = advance)", money: true, width: 14 },
      { header: "Charged (₹)", money: true, width: 13 },
      { header: "Paid (₹)", money: true, width: 13 },
      ...(writtenOff ? [{ header: `${sentence(letOffWords(flats))} (₹)`, money: true, width: 13 }] : []),
      ...closing.columns,
    ],
    rows,
    footer: [
      ["", "Total", null, demand, paid, ...(writtenOff ? [writtenOff] : []), ...closing.blank],
      ["", "Still to be received (dues)", null, null, null, ...(writtenOff ? [null] : []), ...closing.due],
      ["", "Paid in advance", null, null, null, ...(writtenOff ? [null] : []), ...closing.advance],
    ],
  };
}
