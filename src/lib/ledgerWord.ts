/**
 * Members' accounts as report tables for Word files (docx.ts): the same
 * columns as the Excel ledgers (ledgerExcel.ts), in plain words.
 */
import { formatDate } from "@/lib/dateFormat";
import {
  type FlatStatement,
  type MemberStatement,
  balanceStatusLabel,
  flatOwnersLabel,
  formatMemberLocation,
  membershipLabel,
  monthYear,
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

/** One member's account for the year: what was charged, what was paid. */
export function memberStatementTable(s: MemberStatement, societyName: string, yearLabel: string): ExcelTable {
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
    ...paidUpToNote(s.rows),
    ...(charged.length > 1 ? [`Charges: ${charged.map((c) => `${c.name} ${c.demand.toFixed(2)}`).join(", ")}.`] : []),
    ...(s.otherEntries.length
      ? [
          `Other entries (not counted against dues): ${s.otherEntries
            .map((t) => `${formatDate(t.date)} ${t.transactionType === "income" ? "received" : "paid"} ${Number(t.amount).toFixed(2)}`)
            .join("; ")}.`,
        ]
      : []),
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
      { header: s.writtenOff > 0 ? "Paid / written off (₹)" : "Paid (₹)", money: true, width: 13 },
      { header: "Balance (₹)", money: true, width: 13 },
      { header: "Status", width: 13 },
    ],
    rows,
    footer: [["", "", "Total for the year / closing balance", s.debitTotal, s.creditTotal, Math.abs(s.closingDue), status(s.closingDue, s.closingPaidUpTo)]],
    notes: notes.length ? notes : undefined,
  };
}

/** One line per member: opening, charged, paid, closing. */
export function duesSummaryTable(statements: MemberStatement[], societyName: string, yearLabel: string): ExcelTable {
  const writtenOff = statements.reduce((sum, s) => sum + s.writtenOff, 0);
  let opening = 0;
  let demand = 0;
  let paid = 0;
  let due = 0;
  let advance = 0;
  const rows = statements.map((s): ExcelCell[] => {
    opening += s.openingDue;
    demand += s.demandTotal;
    paid += s.netPaid;
    if (s.closingDue > 0) due += s.closingDue;
    else advance += -s.closingDue;
    return [formatMemberLocation(s.member), s.member.name, s.openingDue, s.demandTotal, s.netPaid, ...(writtenOff ? [s.writtenOff || null] : []), Math.abs(s.closingDue), status(s.closingDue, s.closingPaidUpTo)];
  });
  return {
    sheet: "Summary",
    title: [societyName, "Members' dues – charged and paid", `Financial year ${yearLabel}`],
    columns: [
      { header: "Flat", width: 10 },
      { header: "Member", width: 26 },
      { header: "Opening (₹) (- = advance)", money: true, width: 14 },
      { header: "Charged (₹)", money: true, width: 13 },
      { header: "Paid (₹)", money: true, width: 13 },
      ...(writtenOff ? [{ header: "Written off (₹)", money: true, width: 13 }] : []),
      { header: "Closing (₹)", money: true, width: 13 },
      { header: "Due / advance", width: 10 },
    ],
    rows,
    footer: [
      ["", "Total", opening, demand, paid, ...(writtenOff ? [writtenOff] : []), null, ""],
      ["", "Still to be received (dues)", null, null, null, ...(writtenOff ? [null] : []), due, "Due"],
      ["", "Paid in advance", null, null, null, ...(writtenOff ? [null] : []), advance, "Advance"],
    ],
  };
}

/** One flat for the year, every owner together, one running balance. */
export function flatStatementTable(flat: FlatStatement, societyName: string, yearLabel: string): ExcelTable {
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
  const notes = paidUpToNote(flat.rows);
  return {
    sheet: flat.location,
    title: [societyName, `Flat account – ${flat.location}`, `Financial year ${yearLabel} · ${flatOwnersLabel(flat)}`],
    columns: [
      { header: "Date", width: 11 },
      { header: "Member", width: 18 },
      { header: "Receipt no.", width: 10 },
      { header: "Details", width: 28 },
      { header: "Charged (₹)", money: true, width: 13 },
      { header: flat.writtenOff > 0 ? "Paid / written off (₹)" : "Paid (₹)", money: true, width: 13 },
      { header: "Balance (₹)", money: true, width: 13 },
      { header: "Status", width: 13 },
    ],
    rows,
    footer: [["", "", "", "Total for the year / closing balance", flat.debitTotal, flat.creditTotal, Math.abs(flat.closingDue), status(flat.closingDue, flat.closingPaidUpTo)]],
    notes: notes.length ? notes : undefined,
  };
}

/** One line per flat (owners of the year added together). */
export function flatSummaryTable(flats: FlatStatement[], societyName: string, yearLabel: string): ExcelTable {
  const writtenOff = flats.reduce((sum, f) => sum + f.writtenOff, 0);
  let demand = 0;
  let paid = 0;
  let due = 0;
  let advance = 0;
  const rows = flats.map((f): ExcelCell[] => {
    demand += f.demandTotal;
    paid += f.netPaid;
    if (f.closingDue > 0) due += f.closingDue;
    else advance += -f.closingDue;
    return [f.location, flatOwnersLabel(f), f.openingDue, f.demandTotal, f.netPaid, ...(writtenOff ? [f.writtenOff || null] : []), Math.abs(f.closingDue), status(f.closingDue, f.closingPaidUpTo)];
  });
  return {
    sheet: "Summary",
    title: [societyName, "Flats' dues – charged and paid", `Financial year ${yearLabel}`],
    columns: [
      { header: "Flat", width: 10 },
      { header: "Owners", width: 26 },
      { header: "Opening (₹) (- = advance)", money: true, width: 14 },
      { header: "Charged (₹)", money: true, width: 13 },
      { header: "Paid (₹)", money: true, width: 13 },
      ...(writtenOff ? [{ header: "Written off (₹)", money: true, width: 13 }] : []),
      { header: "Closing (₹)", money: true, width: 13 },
      { header: "Due / advance", width: 10 },
    ],
    rows,
    footer: [
      ["", "Total", null, demand, paid, ...(writtenOff ? [writtenOff] : []), null, ""],
      ["", "Still to be received (dues)", null, null, null, ...(writtenOff ? [null] : []), due, "Due"],
      ["", "Paid in advance", null, null, null, ...(writtenOff ? [null] : []), advance, "Advance"],
    ],
  };
}
