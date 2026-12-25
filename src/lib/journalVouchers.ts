/**
 * Journal vouchers: one for each adjustment of the year (the Adjustments
 * page), to sign and file with the payment vouchers. The auditor looks for
 * the reason of each entry and for the paper it rests on, as no money moves
 * and no bill says it.
 *
 * They are numbered by date, in one series that starts again on 1 April. The
 * numbers aren't kept: they are the same each time as long as no adjustment
 * with an earlier date is added or taken away.
 */
import { type AccountsResult, type ChartConfig, type Journal, accountInfo } from "@/lib/accounts";
import { formatDate } from "@/lib/dateFormat";
import { amountInWords } from "@/lib/format";
import type { MemberDuesRecord } from "@/lib/memberDues";
import { type Paper, type PaperLine, societyLines } from "@/lib/paper";
import { BETWEEN, PAGE_HEIGHT, linesHeight } from "@/lib/paperPages";
import type { SocietyProfile } from "@/lib/society";

const round2 = (n: number) => Math.round(n * 100) / 100 || 0;

export interface JournalVoucher {
  id: string;
  /** "JV-1" */
  number: string;
  date: number;
  narration: string;
  /** The accounts by the society's own names; one of the two amounts is 0. */
  lines: Array<{ name: string; debit: number; credit: number }>;
  total: number;
  /** What becomes of it next year, as the Adjustments page says it. */
  next: string;
  /** Known for dues written off, otherwise written by hand. */
  resolution: string;
  paper: string;
}

/** What the Adjustments page says of an entry that goes on into next year. */
const nextYear = (j: Omit<Journal, "id">): string =>
  !j.reverseNextYear ? "" : (j.lines || []).some((l) => l.account === "payables") ? "Unpaid: goes on into next year" : "Turns around on 1 April";

/** The adjustments of a year and the members' dues written off in it, by date. */
export function journalVouchers(
  year: { journals?: Record<string, Omit<Journal, "id">> | null; memberDues?: Record<string, MemberDuesRecord> | null },
  accounts: Pick<AccountsResult, "postings"> | null,
  chart: ChartConfig,
): JournalVoucher[] {
  const name = (account: string, head?: string | null) =>
    [accountInfo(account, chart).name, head ? accountInfo(head, chart).name : ""].filter(Boolean).join(" – ");
  const entries: Array<Omit<JournalVoucher, "number" | "total"> & { createdAt: number }> = [];
  Object.entries(year.journals || {}).forEach(([id, j]) =>
    entries.push({
      id,
      createdAt: Number(j.createdAt) || 0,
      date: Number(j.date) || 0,
      narration: j.narration || "Adjustment",
      lines: (j.lines || []).map((l) => ({ name: name(l.account, l.head), debit: Number(l.debit) || 0, credit: Number(l.credit) || 0 })),
      next: nextYear(j),
      resolution: "",
      paper: "",
    }),
  );
  (accounts?.postings || []).forEach((p) => {
    if (p.source !== "write-off") return;
    const record = year.memberDues?.[p.memberId || ""]?.writeOffs?.[p.ref];
    const meeting = record && !record.interestOnly && record.meetingDate ? `General body meeting of ${formatDate(record.meetingDate)}` : "";
    entries.push({
      id: p.ref,
      createdAt: Number(record?.createdAt) || 0,
      date: p.date,
      narration: p.narration,
      lines: p.lines.map((l) => ({ name: name(l.account), debit: Math.max(l.amount, 0), credit: Math.max(-l.amount, 0) })),
      next: "",
      resolution: [meeting, record?.resolution ? `no. ${record.resolution}` : ""].filter(Boolean).join(", "),
      paper: [record?.certificate && `Auditor's certificate ${record.certificate}`, record?.approval && `Registrar's approval ${record.approval}`]
        .filter(Boolean)
        .join("; "),
    });
  });
  return entries
    .map(({ lines, ...e }) => ({ ...e, lines: lines.filter((l) => l.debit || l.credit) }))
    .filter((e) => e.lines.length > 0)
    .sort((a, b) => a.date - b.date || a.createdAt - b.createdAt)
    .map(({ id, date, narration, lines, next, resolution, paper }, i) => ({
      id,
      number: `JV-${i + 1}`,
      date,
      narration,
      lines,
      total: round2(lines.reduce((sum, l) => sum + l.debit, 0)),
      next,
      resolution,
      paper,
    }));
}

/** One voucher, with a heading of its own: two stand on a page. */
function voucherLines(v: JournalVoucher, society: SocietyProfile): PaperLine[] {
  return [
    { kind: "text", text: society.name || "Society", bold: true, align: "center" },
    { kind: "text", text: societyLines(society).join(" · ").replace(/[\s,]*\n\s*/g, ", "), small: true, align: "center" },
    { kind: "text", text: `Journal voucher ${v.number} · ${formatDate(v.date)}`, bold: true, align: "center" },
    {
      kind: "table",
      table: {
        sheet: v.number,
        title: [],
        columns: [{ header: "Account", width: 60 }, { header: "Debit (₹)", money: true }, { header: "Credit (₹)", money: true }],
        rows: v.lines.map((l) => [l.credit ? `To ${l.name}` : `${l.name} Dr`, l.debit || null, l.credit || null]),
        footer: [["Total", v.total, round2(v.lines.reduce((sum, l) => sum + l.credit, 0))]],
      },
    },
    {
      kind: "facts",
      rows: [
        ["Amount in words", amountInWords(v.total)],
        ["Why", v.narration],
        ...(v.next ? [["Next year", v.next] as [string, string]] : []),
        ["Supporting paper", v.paper],
        ["Resolution, if any", v.resolution],
      ],
    },
    {
      kind: "sign",
      places: [
        { above: [], name: "Prepared by", below: ["Treasurer"] },
        { above: [], name: "Approved by", below: ["Secretary"] },
        { above: [], name: "Approved by", below: ["Chairman"] },
      ],
    },
  ].filter((line) => line.kind !== "text" || line.text) as PaperLine[];
}

/** The vouchers in their order, two on a page where both fit. */
export function journalVoucherPapers(vouchers: JournalVoucher[], society: SocietyProfile): Paper[] {
  const pages: PaperLine[][] = [];
  let left = 0;
  vouchers.forEach((v) => {
    const lines = voucherLines(v, society);
    const below: PaperLine[] = [{ kind: "gap", as: "cut" }, ...lines];
    if (left >= linesHeight(below) + BETWEEN) {
      pages[pages.length - 1].push(...below);
      left = 0;
    } else {
      pages.push(lines);
      left = PAGE_HEIGHT - linesHeight(lines);
    }
  });
  return pages.map((lines) => ({ society, title: "", lines, noHead: true }));
}
