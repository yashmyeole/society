/**
 * Balance slips: what the books say each flat owes on a day, for the member
 * to sign and give back, three on a page, and a list to tick off which came
 * back. Everything up to the end of that day counts, read from the members'
 * accounts as in the register of every flat (flatsRegister.ts), so the slips
 * of the year's last day come to the members' dues of the balance sheet.
 */
import { formatDate } from "@/lib/dateFormat";
import { type DuesLot, unpaidLots } from "@/lib/duesKinds";
import { type FlatLine, type FlatsRegisterData, flatsRegister } from "@/lib/flatsRegister";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange, isMemberOnDate, statementsAsOn } from "@/lib/memberDues";
import type { Paper, PaperLine } from "@/lib/paper";
import type { SocietyProfile } from "@/lib/society";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

interface Part {
  name: string;
  amount: number;
}

export interface BalanceSlip {
  memberId: string;
  flat: string;
  name: string;
  /** Owed at the end of the day; minus: paid in advance. */
  balance: number;
  /** What the balance to pay is for. */
  parts: Part[];
  /** How it came about since the first day of the year; minus: paid or no longer owed. */
  steps: Part[];
  receipts: string[];
}

const steps = (l: FlatLine): Part[] =>
  [
    { name: l.opening < 0 ? "paid in advance" : "old dues", amount: l.opening },
    { name: "billed", amount: round2(Object.values(l.charges).reduce((sum, n) => sum + n, 0)) },
    { name: "interest", amount: l.interest },
    { name: l.received < 0 ? "cheques returned" : "paid", amount: -l.received },
    { name: "advance paid back", amount: l.paidBack },
    { name: "written off", amount: -l.waived },
    { name: l.moved < 0 ? "handed over with the flat" : "taken over with the flat", amount: l.moved },
  ].filter((step) => Math.abs(step.amount) > 0.004);

/** A slip for everyone who is a member on that day, and for who has left and still has a balance. */
export function balanceSlips(data: FlatsRegisterData, day: number): BalanceSlip[] {
  const range = getFinancialYearRange(data.yearLabel);
  if (!range) return [];
  const d = new Date(day);
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - 1;
  const wholeYear = end >= range.end - 1;
  const bills = `bills of FY ${data.yearLabel}`;
  const kinds = ["earlier years", "taken over with the flat", bills, "interest"];
  const kindOf = (lot: DuesLot) => (lot.interest ? "interest" : lot.takenOver ? "taken over with the flat" : lot.before ? "earlier years" : bills);
  const statements = wholeYear ? data.statements : statementsAsOn(data.statements, end);
  const unpaid = new Map(Array.from(unpaidLots(statements.values(), wholeYear), ([s, lots]) => [s.member.id, lots]));

  return (flatsRegister(data, "year", end)?.lines || []).flatMap((line) => {
    const member = data.members.find((m) => m.id === line.memberId);
    if (!member || (!line.closing && !isMemberOnDate(member, day))) return [];
    const lots = unpaid.get(line.memberId) || [];
    return [{
      memberId: line.memberId,
      flat: line.flat,
      name: member.name,
      balance: line.closing,
      parts: kinds
        .map((name) => ({ name, amount: round2(lots.reduce((sum, lot) => (kindOf(lot) === name ? sum + lot.amount : sum), 0)) }))
        .filter((part) => part.amount),
      steps: steps(line),
      receipts: line.receipts,
    }];
  });
}

const balanceText = (balance: number) => (balance > 0 ? `${formatMoney(balance)} to pay` : balance < 0 ? `${formatMoney(-balance)} paid in advance` : "nothing to pay");

/** "₹1,600.00 old dues + ₹11,700.00 billed − ₹9,600.00 paid" */
const sumText = (parts: Part[]) => parts.map(({ name, amount }, i) => `${amount < 0 ? "−\u00a0" : i ? "+\u00a0" : ""}${formatMoney(Math.abs(amount))} ${name}`).join(" ");

export interface SlipOptions {
  society: SocietyProfile;
  yearLabel: string;
  day: number;
  /** The day the slips are printed: they are to come back within ten days. */
  printed: number;
}

const DAYS_TO_REPLY = 10;
const ON_A_PAGE = 3;
/** Letters on a line beside "Made up of", and how many such lines a page has room for. */
const LETTERS = 80;
const LINES = 15;

/** The words of a slip beside "Made up of", "Since 01/04/2025" and "Receipts". */
function slipFacts(slip: BalanceSlip, yearLabel: string): Array<[label: string, value: string]> {
  const start = getFinancialYearRange(yearLabel)?.start;
  const nothingPaid = !slip.steps.some((step) => step.name === "paid");
  return [
    ["Made up of", sumText(slip.parts)],
    [`Since ${start ? formatDate(start) : "the year began"}`, [sumText(slip.steps) || "nothing billed", nothingPaid ? "nothing paid" : ""].filter(Boolean).join(", ")],
    ["Receipts", slip.receipts.join(", ")],
  ].filter((row): row is [string, string] => !!row[1]);
}

function slipLines(slip: BalanceSlip, { society, yearLabel, day, printed }: SlipOptions): PaperLine[] {
  const returnBy = new Date(printed).setDate(new Date(printed).getDate() + DAYS_TO_REPLY);
  return [
    { kind: "text", text: society.name || "Society", bold: true },
    { kind: "text", text: `Balance slip, as per the society's books. Please sign it and give it back by ${formatDate(returnBy)}.`, small: true },
    { kind: "text", text: `${[slip.flat, slip.name].filter(Boolean).join(" · ")}\nBalance on ${formatDate(day)}: ${balanceText(slip.balance)}`, bold: true },
    { kind: "facts", rows: slipFacts(slip, yearLabel) },
    { kind: "fill", label: "☐ I agree.\u2003☐ I don't agree, because" },
    { kind: "sign", places: ["Member's signature", "Date"] },
  ];
}

/** The slips, three on a page with a line to cut between them; fewer where there is much to say. */
export function slipPapers(slips: BalanceSlip[], options: SlipOptions): Paper[] {
  const linesOf = (slip: BalanceSlip) => slipFacts(slip, options.yearLabel).reduce((lines, [, value]) => lines + Math.ceil(value.length / LETTERS), 0);
  const pages: BalanceSlip[][] = [];
  slips.forEach((slip) => {
    const page = pages[pages.length - 1];
    if (page && page.length < ON_A_PAGE && [...page, slip].reduce((lines, s) => lines + linesOf(s), 0) <= LINES) page.push(slip);
    else pages.push([slip]);
  });
  return pages.map((page) => ({
    society: options.society,
    title: "",
    noHead: true,
    lines: page.flatMap((slip, i): PaperLine[] => [...(i ? [{ kind: "gap", as: "cut" } as const] : []), ...slipLines(slip, options)]),
  }));
}

/** The list to tick off which slips came back, for the auditor. */
export function slipList(slips: BalanceSlip[], { society, yearLabel, day, printed }: SlipOptions): Paper {
  const yearEnd = getFinancialYearRange(yearLabel)?.end;
  const sum = (of: (s: BalanceSlip) => number) => round2(slips.reduce((total, s) => total + of(s), 0));
  const due = (s: BalanceSlip) => Math.max(s.balance, 0);
  const advance = (s: BalanceSlip) => Math.max(-s.balance, 0);
  return {
    society,
    title: "Balance slips given out",
    subtitle: `Balances on ${formatDate(day)} · printed on ${formatDate(printed)}`,
    landscape: false,
    lines: [
      {
        kind: "table",
        table: {
          sheet: "Balance slips",
          title: [],
          columns: [
            { header: "Flat", width: 9, nowrap: true },
            { header: "Member", width: 26 },
            { header: "To pay (₹)", width: 13, money: true },
            { header: "Paid in advance (₹)", width: 13, money: true },
            { header: "Came back on", width: 13 },
            { header: "Agrees?", width: 10 },
            { header: "Remarks", width: 20 },
          ],
          rows: slips.map((s) => [s.flat, s.name, due(s) || null, advance(s) || null, "", "", ""]),
          footer: [["Total", `${slips.length} slip${slips.length === 1 ? "" : "s"}`, sum(due), sum(advance), "", "", ""]],
          ...(yearEnd && formatDate(yearEnd - 1) === formatDate(day) ? { notes: ["Compare the two totals with the members' dues and the advances from members in the balance sheet."] } : {}),
        },
      },
      { kind: "sign", places: ["Treasurer", "Secretary"] },
    ],
  };
}
