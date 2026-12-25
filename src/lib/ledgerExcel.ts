import ExcelJS, { type Alignment, type Worksheet } from "exceljs";
import { formatDate } from "@/lib/dateFormat";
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
  otherEntry,
} from "@/lib/memberDues";

const sentence = (words: string) => words[0].toUpperCase() + words.slice(1);

const center: Partial<Alignment> = {
  horizontal: "center",
  vertical: "middle",
  wrapText: true,
};

const thinBorder = {
  top: { style: "thin" as const },
  left: { style: "thin" as const },
  bottom: { style: "thin" as const },
  right: { style: "thin" as const },
};

const headerBorder = {
  top: { style: "thin" as const, color: { argb: "FF000000" } },
  left: { style: "thin" as const, color: { argb: "FF000000" } },
  bottom: { style: "thin" as const, color: { argb: "FF000000" } },
  right: { style: "thin" as const, color: { argb: "FF000000" } },
};

const columnLetter = (n: number) => String.fromCharCode(64 + n);

function addTitle(sheet: Worksheet, lines: string[], columns: number) {
  lines.forEach((text, index) => {
    const row = sheet.addRow([text]);
    row.getCell(1).font = {
      bold: true,
      size: index === 0 ? 16 : 12,
      color: { argb: "FF1F4E78" },
    };
    row.getCell(1).alignment = center;
    sheet.mergeCells(`A${row.number}:${columnLetter(columns)}${row.number}`);
  });
  sheet.addRow([]);
}

function addHeader(sheet: Worksheet, headers: string[]) {
  const headerRow = sheet.addRow(headers);
  headerRow.eachCell((c) => {
    c.border = headerBorder;
    c.alignment = center;
    c.fill = {
      type: "pattern" as const,
      pattern: "solid",
      fgColor: { argb: "FF366092" },
    };
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
  });
}

function styleTotalRow(row: ExcelJS.Row) {
  row.eachCell((c) => {
    c.border = thinBorder;
    c.font = { bold: true };
    c.fill = {
      type: "pattern" as const,
      pattern: "solid",
      fgColor: { argb: "FFE7E6E6" },
    };
  });
}

const setMoneyFormat = (row: ExcelJS.Row, cells: number[]) =>
  cells.forEach((i) => (row.getCell(i).numFmt = "0.00"));

/** Excel sheet names: max 31 chars, no \ / ? * [ ] :, unique. */
export function uniqueSheetName(name: string, used: Set<string>): string {
  const base = (name.replace(/[\\/?*[\]:]/g, " ").trim() || "Sheet").slice(
    0,
    31,
  );
  let candidate = base;
  let n = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` (${n++})`;
    candidate = `${base.slice(0, 31 - suffix.length)}${suffix}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

export async function downloadWorkbook(
  workbook: ExcelJS.Workbook,
  filename: string,
) {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/** Demand vs actual statement for one member. */
export function addMemberStatementSheet(
  workbook: ExcelJS.Workbook,
  {
    sheetName,
    societyName,
    yearLabel,
    statement,
    now = Date.now(),
  }: {
    sheetName: string;
    societyName: string;
    yearLabel: string;
    statement: MemberStatement;
    now?: number;
  },
) {
  const sheet = workbook.addWorksheet(sheetName);
  sheet.columns = [
    { width: 12 },
    { width: 12 },
    { width: 46 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 20 },
  ];

  const { member } = statement;
  const location = formatMemberLocation(member);
  const period = membershipLabel(member);
  addTitle(
    sheet,
    [
      societyName,
      `DUES LEDGER - ${member.name}${location ? ` (${location})` : ""}`,
      `FINANCIAL YEAR: ${yearLabel}${period ? `  |  Member ${period}` : ""}`,
    ],
    7,
  );

  addHeader(sheet, [
    "Date",
    "Receipt No",
    "Particulars",
    "Charged (₹)",
    statement.writtenOff > 0 ? `Paid / ${letOffWords([statement])} (₹)` : "Paid (₹)",
    "Balance (₹)",
    "Status",
  ]);

  const openingRow = sheet.addRow([
    "",
    "",
    "Opening balance brought forward",
    "",
    "",
    Math.abs(statement.openingDue),
    balanceStatusLabel(statement.openingDue),
  ]);
  setMoneyFormat(openingRow, [6]);
  openingRow.eachCell((c) => (c.border = thinBorder));

  statement.rows.forEach((r) => {
    const row = sheet.addRow([
      r.date === null ? "" : formatDate(r.date),
      r.receiptNumber || "",
      `${r.particulars}${r.upcoming ? " (upcoming)" : ""}`,
      r.debit ? r.debit : "",
      r.credit ? r.credit : "",
      Math.abs(r.balance),
      balanceStatusLabel(r.balance, r.paidUpTo),
    ]);
    setMoneyFormat(row, [4, 5, 6]);
    row.eachCell((c) => (c.border = thinBorder));
  });

  const totalRow = sheet.addRow([
    "",
    "",
    "TOTAL FOR THE YEAR / CLOSING BALANCE",
    statement.debitTotal,
    statement.creditTotal,
    Math.abs(statement.closingDue),
    balanceStatusLabel(statement.closingDue, statement.closingPaidUpTo),
  ]);
  setMoneyFormat(totalRow, [4, 5, 6]);
  styleTotalRow(totalRow);

  sheet.addRow([]);
  const summary: Array<[string, number, string?]> = [
    [
      "Opening balance",
      Math.abs(statement.openingDue),
      balanceStatusLabel(statement.openingDue),
    ],
  ];
  const charged = statement.charges.filter((c) => c.demand > 0);
  charged.forEach((c) => summary.push([`Charged – ${c.name}`, c.demand]));
  summary.push(
    [charged.length > 1 ? "Total charged" : "Charged", statement.demandTotal],
    ["Paid (net of reversals/refunds)", statement.netPaid],
  );
  if (statement.writtenOff > 0) summary.push([sentence(letOffWords([statement]).replace(/^written/, "dues written")), statement.writtenOff]);
  if (statement.transferNet !== 0) {
    summary.push([
      "Balance moved on flat transfer",
      Math.abs(statement.transferNet),
      statement.transferNet > 0 ? "Taken over" : "Handed over",
    ]);
  }
  if (statement.hasUpcomingDemand) {
    summary.push([
      `Balance today, ${formatDate(now)}`,
      Math.abs(statement.dueAsOfToday),
      balanceStatusLabel(statement.dueAsOfToday, statement.todayPaidUpTo),
    ]);
  }
  summary.push([
    statement.hasUpcomingDemand ? "Closing balance, with bills to come" : "Closing balance",
    Math.abs(statement.closingDue),
    balanceStatusLabel(statement.closingDue, statement.closingPaidUpTo),
  ]);
  summary.forEach(([label, value, status]) => {
    const row = sheet.addRow(["", "", label, "", "", value, status || ""]);
    row.getCell(3).font = { bold: true };
    setMoneyFormat(row, [6]);
  });

  if (statement.otherEntries.length > 0) {
    sheet.addRow([]);
    const note = sheet.addRow([
      "",
      "",
      "Other entries for this member (not adjusted against dues)",
    ]);
    note.getCell(3).font = { bold: true };
    statement.otherEntries.forEach((t) => {
      const row = sheet.addRow([
        formatDate(t.date),
        t.receiptNumber || "",
        otherEntry(t).text,
        "",
        otherEntry(t).amount,
      ]);
      setMoneyFormat(row, [5]);
    });
  }

  return sheet;
}

/**
 * One line per member: opening, demand of each head, total demand, paid,
 * closing.
 */
export function addDuesSummarySheet(
  workbook: ExcelJS.Workbook,
  {
    societyName,
    yearLabel,
    statements,
    now = Date.now(),
  }: {
    societyName: string;
    yearLabel: string;
    statements: MemberStatement[];
    now?: number;
  },
) {
  const sheet = workbook.addWorksheet("Dues Summary");
  // Every statement of a year lists the same heads in the same order.
  const heads = (statements[0]?.charges || []).map((c) => ({
    id: c.headId,
    name: c.name,
  }));
  const showHeads = heads.length > 1;
  const headCols = showHeads ? heads.length : 0;
  // Column numbers (1-based)
  const writtenOff = statements.reduce((sum, st) => sum + st.writtenOff, 0);
  const demandCol = 6 + headCols;
  const paidCol = demandCol + 1;
  // A year that isn't over: what is due today stands before the balance with the bills to come.
  const lastDay = lastDayToCome(yearLabel, now);
  const todayCol = paidCol + (writtenOff ? 2 : 1);
  const closingCol = todayCol + (lastDay === null ? 0 : 2);
  const lastCol = closingCol + 1;

  sheet.columns = [
    { width: 12 },
    { width: 30 },
    { width: 22 },
    { width: 14 },
    { width: 9 },
    ...Array.from({ length: headCols }, () => ({ width: 14 })),
    { width: 14 },
    { width: 14 },
    ...(writtenOff ? [{ width: 14 }] : []),
    ...(lastDay === null ? [] : [{ width: 14 }, { width: 20 }]),
    { width: 14 },
    { width: 20 },
  ];
  addTitle(
    sheet,
    [societyName, "MEMBER-WISE DEMAND vs COLLECTION", `FINANCIAL YEAR: ${yearLabel}${lastDay === null ? "" : `  |  AS ON ${formatDate(now)}`}`],
    lastCol,
  );
  addHeader(sheet, [
    "Flat",
    "Member",
    "Membership",
    "Opening (₹)",
    "Due/Adv",
    ...(showHeads ? heads.map((h) => `${h.name} (₹)`) : []),
    showHeads ? "Total charged (₹)" : "Charged (₹)",
    "Paid (₹)",
    ...(writtenOff ? [`${sentence(letOffWords(statements))} (₹)`] : []),
    ...(lastDay === null ? ["Closing (₹)"] : ["Due today (₹)", "Today", `On ${formatDate(lastDay)}, with bills to come (₹)`]),
    "Status",
  ]);

  const moneyCols = [4, ...Array.from({ length: headCols }, (_, i) => 6 + i), demandCol, paidCol, ...(writtenOff ? [paidCol + 1] : []), ...(lastDay === null ? [] : [todayCol]), closingCol];
  const headTotals = heads.map(() => 0);
  let demand = 0;
  let paid = 0;
  let totalDue = 0;
  let totalAdvance = 0;
  let dueToday = 0;
  let advanceToday = 0;
  statements.forEach((s) => {
    demand += s.demandTotal;
    paid += s.netPaid;
    if (s.closingDue > 0) totalDue += s.closingDue;
    else totalAdvance += -s.closingDue;
    dueToday += Math.max(s.dueAsOfToday, 0);
    advanceToday += Math.max(-s.dueAsOfToday, 0);
    const perHead = heads.map((h, i) => {
      const value = s.charges.find((c) => c.headId === h.id)?.demand || 0;
      headTotals[i] += value;
      return value;
    });
    const row = sheet.addRow([
      formatMemberLocation(s.member),
      s.member.name,
      membershipLabel(s.member),
      Math.abs(s.openingDue),
      balanceStatusLabel(s.openingDue),
      ...(showHeads ? perHead : []),
      s.demandTotal,
      s.netPaid,
      ...(writtenOff ? [s.writtenOff || ""] : []),
      ...(lastDay === null ? [] : [Math.abs(s.dueAsOfToday), balanceStatusLabel(s.dueAsOfToday, s.todayPaidUpTo)]),
      Math.abs(s.closingDue),
      balanceStatusLabel(s.closingDue, s.closingPaidUpTo),
    ]);
    setMoneyFormat(row, moneyCols);
    row.eachCell((c) => (c.border = thinBorder));
  });

  const blanks = (n: number) => Array.from({ length: n }, () => "");
  const totalRow = sheet.addRow([
    "",
    "TOTAL",
    "",
    "",
    "",
    ...(showHeads ? headTotals : []),
    demand,
    paid,
    ...(writtenOff ? [writtenOff] : []),
  ]);
  setMoneyFormat(totalRow, moneyCols.slice(1, lastDay === null ? -1 : -2));
  styleTotalRow(totalRow);
  const dueRow = sheet.addRow(["", "Total dues receivable", ...blanks(todayCol - 3), ...(lastDay === null ? [] : [dueToday, "Due"]), totalDue, "Due"]);
  setMoneyFormat(dueRow, [todayCol, closingCol]);
  styleTotalRow(dueRow);
  const advRow = sheet.addRow(["", "Total advance received", ...blanks(todayCol - 3), ...(lastDay === null ? [] : [advanceToday, "Advance"]), totalAdvance, "Advance"]);
  setMoneyFormat(advRow, [todayCol, closingCol]);
  styleTotalRow(advRow);
  return sheet;
}

/** One flat as a whole: every owner of the year, one running balance. */
export function addFlatStatementSheet(
  workbook: ExcelJS.Workbook,
  {
    sheetName,
    societyName,
    yearLabel,
    flat,
  }: {
    sheetName: string;
    societyName: string;
    yearLabel: string;
    flat: FlatStatement;
  },
) {
  const sheet = workbook.addWorksheet(sheetName);
  sheet.columns = [
    { width: 12 },
    { width: 24 },
    { width: 12 },
    { width: 46 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 20 },
  ];
  addTitle(
    sheet,
    [
      societyName,
      `FLAT LEDGER - ${flat.location}`,
      `FINANCIAL YEAR: ${yearLabel}  |  ${flatOwnersLabel(flat)}`,
    ],
    8,
  );
  addHeader(sheet, [
    "Date",
    "Member",
    "Receipt No",
    "Particulars",
    "Charged (₹)",
    flat.writtenOff > 0 ? `Paid / ${letOffWords([flat])} (₹)` : "Paid (₹)",
    "Balance (₹)",
    "Status",
  ]);

  const openingRow = sheet.addRow([
    "",
    "",
    "",
    "Opening balance brought forward",
    "",
    "",
    Math.abs(flat.openingDue),
    balanceStatusLabel(flat.openingDue),
  ]);
  setMoneyFormat(openingRow, [7]);
  openingRow.eachCell((c) => (c.border = thinBorder));

  flat.rows.forEach((r) => {
    const row = sheet.addRow([
      r.date === null ? "" : formatDate(r.date),
      r.memberName,
      r.receiptNumber || "",
      `${r.particulars}${r.upcoming ? " (upcoming)" : ""}`,
      r.debit ? r.debit : "",
      r.credit ? r.credit : "",
      Math.abs(r.balance),
      balanceStatusLabel(r.balance, r.paidUpTo),
    ]);
    setMoneyFormat(row, [5, 6, 7]);
    row.eachCell((c) => (c.border = thinBorder));
    if (r.kind === "ownership") {
      row.eachCell((c) => {
        c.font = { bold: true };
        c.fill = {
          type: "pattern" as const,
          pattern: "solid",
          fgColor: { argb: "FFEDE9FE" },
        };
      });
    }
  });

  const totalRow = sheet.addRow([
    "",
    "",
    "",
    "TOTAL FOR THE YEAR / CLOSING BALANCE",
    flat.debitTotal,
    flat.creditTotal,
    Math.abs(flat.closingDue),
    balanceStatusLabel(flat.closingDue, flat.closingPaidUpTo),
  ]);
  setMoneyFormat(totalRow, [5, 6, 7]);
  styleTotalRow(totalRow);

  // Demand by purpose
  const charged = flat.charges.filter((c) => c.demand > 0);
  if (charged.length > 1) {
    sheet.addRow([]);
    charged.forEach((c) => {
      const row = sheet.addRow(["", "", "", `Charged – ${c.name}`, c.demand]);
      row.getCell(4).font = { bold: true };
      setMoneyFormat(row, [5]);
    });
  }

  // Each owner's own account
  if (flat.owners.length > 1) {
    sheet.addRow([]);
    const title = sheet.addRow(["", "OWNERS (each member's own account)"]);
    title.getCell(2).font = { bold: true };
    addHeader(sheet, [
      "",
      "Member",
      "Period",
      "Opening",
      "Charged (₹)",
      "Paid (₹)",
      "Closing (₹)",
      "Status",
    ]);
    flat.owners.forEach((o) => {
      const settle =
        o.transferredOut && !o.transferredOut.carry && o.closingDue !== 0;
      const row = sheet.addRow([
        "",
        o.member.name,
        membershipLabel(o.member),
        formatDueBalance(o.openingDue),
        o.demandTotal,
        o.netPaid,
        Math.abs(o.closingDue),
        `${balanceStatusLabel(o.closingDue, o.closingPaidUpTo)}${settle ? " (settle with member)" : ""}`,
      ]);
      setMoneyFormat(row, [5, 6, 7]);
      row.eachCell((c) => (c.border = thinBorder));
    });
  }

  if (flat.otherEntries.length > 0) {
    sheet.addRow([]);
    const note = sheet.addRow([
      "",
      "",
      "",
      "Other entries for this flat (not adjusted against dues)",
    ]);
    note.getCell(4).font = { bold: true };
    flat.otherEntries.forEach(({ memberName, transaction: t }) => {
      const row = sheet.addRow([
        formatDate(t.date),
        memberName,
        t.receiptNumber || "",
        otherEntry(t).text,
        "",
        otherEntry(t).amount,
      ]);
      setMoneyFormat(row, [6]);
    });
  }

  return sheet;
}

/** One line per flat (owners of the year added together). */
export function addFlatSummarySheet(
  workbook: ExcelJS.Workbook,
  {
    societyName,
    yearLabel,
    flats,
    now = Date.now(),
  }: {
    societyName: string;
    yearLabel: string;
    flats: FlatStatement[];
    now?: number;
  },
) {
  const sheet = workbook.addWorksheet("Flat Summary");
  const heads = (flats[0]?.charges || []).map((c) => ({
    id: c.headId,
    name: c.name,
  }));
  const showHeads = heads.length > 1;
  const headCols = showHeads ? heads.length : 0;
  const writtenOff = flats.reduce((sum, f) => sum + f.writtenOff, 0);
  const demandCol = 5 + headCols;
  const paidCol = demandCol + 1;
  // A year that isn't over: what is due today stands before the balance with the bills to come.
  const lastDay = lastDayToCome(yearLabel, now);
  const todayCol = paidCol + (writtenOff ? 2 : 1);
  const closingCol = todayCol + (lastDay === null ? 0 : 2);
  const lastCol = closingCol + 2;

  sheet.columns = [
    { width: 12 },
    { width: 40 },
    { width: 14 },
    { width: 9 },
    ...Array.from({ length: headCols }, () => ({ width: 14 })),
    { width: 14 },
    { width: 14 },
    ...(writtenOff ? [{ width: 14 }] : []),
    ...(lastDay === null ? [] : [{ width: 14 }, { width: 20 }]),
    { width: 14 },
    { width: 20 },
    { width: 44 },
  ];
  addTitle(
    sheet,
    [societyName, "FLAT-WISE DEMAND vs COLLECTION", `FINANCIAL YEAR: ${yearLabel}${lastDay === null ? "" : `  |  AS ON ${formatDate(now)}`}`],
    lastCol,
  );
  addHeader(sheet, [
    "Flat",
    "Owner(s)",
    "Opening (₹)",
    "Due/Adv",
    ...(showHeads ? heads.map((h) => `${h.name} (₹)`) : []),
    showHeads ? "Total charged (₹)" : "Charged (₹)",
    "Paid (₹)",
    ...(writtenOff ? [`${sentence(letOffWords(flats))} (₹)`] : []),
    ...(lastDay === null ? ["Closing (₹)"] : ["Due today (₹)", "Today", `On ${formatDate(lastDay)}, with bills to come (₹)`]),
    "Status",
    "Owner balances",
  ]);

  const moneyCols = [
    3,
    ...Array.from({ length: headCols }, (_, i) => 5 + i),
    demandCol,
    paidCol,
    ...(writtenOff ? [paidCol + 1] : []),
    ...(lastDay === null ? [] : [todayCol]),
    closingCol,
  ];
  const headTotals = heads.map(() => 0);
  let demand = 0;
  let paid = 0;
  let totalDue = 0;
  let totalAdvance = 0;
  let dueToday = 0;
  let advanceToday = 0;
  flats.forEach((f) => {
    demand += f.demandTotal;
    paid += f.netPaid;
    if (f.closingDue > 0) totalDue += f.closingDue;
    else totalAdvance += -f.closingDue;
    dueToday += Math.max(f.dueAsOfToday, 0);
    advanceToday += Math.max(-f.dueAsOfToday, 0);
    const perHead = heads.map((h, i) => {
      const value = f.charges.find((c) => c.headId === h.id)?.demand || 0;
      headTotals[i] += value;
      return value;
    });
    const owners = f.owners
      .map((o) => {
        const period = membershipLabel(o.member);
        return `${o.member.name}${period ? ` (${period})` : ""}`;
      })
      .join(" → ");
    const ownerBalances =
      f.owners.length > 1
        ? f.owners
            .map((o) => `${o.member.name}: ${formatDueBalance(o.closingDue, o.closingPaidUpTo)}`)
            .join("; ")
        : "";
    const row = sheet.addRow([
      f.location,
      owners,
      Math.abs(f.openingDue),
      balanceStatusLabel(f.openingDue),
      ...(showHeads ? perHead : []),
      f.demandTotal,
      f.netPaid,
      ...(writtenOff ? [f.writtenOff || ""] : []),
      ...(lastDay === null ? [] : [Math.abs(f.dueAsOfToday), balanceStatusLabel(f.dueAsOfToday, f.todayPaidUpTo)]),
      Math.abs(f.closingDue),
      balanceStatusLabel(f.closingDue, f.closingPaidUpTo),
      ownerBalances,
    ]);
    setMoneyFormat(row, moneyCols);
    row.eachCell((c) => (c.border = thinBorder));
    row.getCell(2).alignment = { wrapText: true, vertical: "top" };
  });

  const blanks = (n: number) => Array.from({ length: n }, () => "");
  const totalRow = sheet.addRow([
    "",
    `TOTAL (${flats.length} flats)`,
    "",
    "",
    ...(showHeads ? headTotals : []),
    demand,
    paid,
    ...(writtenOff ? [writtenOff] : []),
  ]);
  setMoneyFormat(totalRow, moneyCols.slice(1, lastDay === null ? -1 : -2));
  styleTotalRow(totalRow);
  const dueRow = sheet.addRow(["", "Total dues receivable", ...blanks(todayCol - 3), ...(lastDay === null ? [] : [dueToday, "Due"]), totalDue, "Due"]);
  setMoneyFormat(dueRow, [todayCol, closingCol]);
  styleTotalRow(dueRow);
  const advRow = sheet.addRow(["", "Total advance received", ...blanks(todayCol - 3), ...(lastDay === null ? [] : [advanceToday, "Advance"]), totalAdvance, "Advance"]);
  setMoneyFormat(advRow, [todayCol, closingCol]);
  styleTotalRow(advRow);
  return sheet;
}

/** Plain income/expense ledger for a head or a non-member person. */
export function addSimpleLedgerSheet(
  workbook: ExcelJS.Workbook,
  {
    sheetName,
    societyName,
    yearLabel,
    title,
    openingBalance,
    transactions,
  }: {
    sheetName: string;
    societyName: string;
    yearLabel: string;
    title: string;
    openingBalance: number;
    transactions: DuesTransaction[];
  },
) {
  const sheet = workbook.addWorksheet(sheetName);
  sheet.columns = [
    { width: 12 },
    { width: 12 },
    { width: 34 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
  ];
  addTitle(
    sheet,
    [societyName, `LEDGER - ${title}`, `FINANCIAL YEAR: ${yearLabel}`],
    6,
  );
  addHeader(sheet, [
    "Date",
    "Receipt No",
    "Details",
    "Income (₹)",
    "Expense (₹)",
    "Balance (₹)",
  ]);

  let balance = openingBalance;
  let totalIncome = 0;
  let totalExpense = 0;
  if (openingBalance !== 0) {
    const row = sheet.addRow(["", "", "Opening balance", "", "", openingBalance]);
    setMoneyFormat(row, [6]);
    row.eachCell((c) => (c.border = thinBorder));
  }
  transactions.forEach((t) => {
    const income =
      t.transactionType === "income"
        ? t.type === "debit"
          ? -t.amount
          : t.amount
        : 0;
    const expense = t.transactionType === "expense" ? t.amount : 0;
    totalIncome += income;
    totalExpense += expense;
    balance += income - expense;
    let details =
      t.transactionType === "income"
        ? `Income from ${t.memberName || t.incomeType || ""}`
        : `Expense: ${t.reason || t.expenseType || ""}`;
    if (t.paymentMethod === "cheque" && t.chequeNumber) {
      details += ` (Cheque: ${t.chequeNumber})`;
    }
    const row = sheet.addRow([
      formatDate(t.date),
      t.receiptNumber || "",
      details,
      t.transactionType === "income" ? income : "",
      t.transactionType === "expense" ? expense : "",
      balance,
    ]);
    setMoneyFormat(row, [4, 5, 6]);
    row.eachCell((c) => (c.border = thinBorder));
  });
  const totalRow = sheet.addRow(["", "", "TOTAL", totalIncome, totalExpense, balance]);
  setMoneyFormat(totalRow, [4, 5, 6]);
  styleTotalRow(totalRow);
  return sheet;
}
