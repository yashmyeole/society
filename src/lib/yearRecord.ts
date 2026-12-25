/**
 * Deleting a financial year, and putting it back.
 *
 * The year's own record (opening figures, members' opening dues, charges,
 * adjustments …) goes; its entries stay in the database, on no page, because
 * they are found by the year's id. The whole record is kept in the activity
 * log (AuditInput.keepWhole), so the same year with the same id can be written
 * again from the Activity page, and its entries are there again.
 */
import type { AuditEntry } from "@/lib/audit";
import { type EntryLike, activeEntries, moneyInAndOut } from "@/lib/entries";
import { formatMoney } from "@/lib/format";
import { normaliseDemands } from "@/lib/memberDues";

type Dict = Record<string, unknown>;

const listOf = (value: unknown): Dict[] =>
  value && typeof value === "object" ? (Object.values(value) as Dict[]).filter((v) => !!v && typeof v === "object") : [];
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const has = (value: unknown) => !!value && typeof value === "object" && Object.keys(value).length > 0;

/** What a year holds, in words: a line each. */
export function yearContents(year: Dict, entries: EntryLike[]): string[] {
  const lines: string[] = [];
  if (entries.length) {
    const { received, paid } = moneyInAndOut(entries);
    const cancelled = entries.length - activeEntries(entries).length;
    lines.push(
      `${count(entries.length, "entry", "entries")}${cancelled ? ` (${cancelled} cancelled)` : ""}: received ${formatMoney(received)}, paid ${formatMoney(paid)}`,
    );
  }
  const items = listOf(year.openingBalances).length;
  const banks = Object.values((year.bankOpenings || {}) as Dict).some((v) => Number(v));
  const money = [
    Number(year.cashOpeningBalance) ? `cash ${formatMoney(Number(year.cashOpeningBalance))}` : "",
    Number(year.bankOpeningBalance) || banks
      ? `bank ${formatMoney([year.bankOpeningBalance, ...Object.values((year.bankOpenings || {}) as Dict)].reduce<number>((s, v) => s + (Number(v) || 0), 0))}`
      : "",
    items ? count(items, "other balance") : "",
  ].filter(Boolean);
  if (money.length) lines.push(`Opening figures: ${money.join(", ")}`);
  const dues = listOf(year.memberDues);
  const owing = dues.filter((d) => Number(d.openingDue)).length;
  if (owing) lines.push(`Opening dues of ${count(owing, "member")}`);
  const writeOffs = dues.reduce((s, d) => s + listOf(d.writeOffs).length, 0);
  if (writeOffs) lines.push(`Dues written off: ${writeOffs}`);
  const charges = normaliseDemands(year).map((h) => h.name);
  if (charges.length) lines.push(`Charges to members: ${charges.join(", ")}`);
  const adjustments = listOf(year.journals).length;
  if (adjustments) lines.push(count(adjustments, "adjustment"));
  const others = [
    has(year.issuedBills) && "bills issued",
    has(year.lastYearFigures) && "last year's income & expenditure, as typed",
    has(year.depreciationRates) && "depreciation rates",
    (has(year.brs) || has(year.brsBanks) || has(year.brsOpening)) && "bank check figures",
    has(year.budget) && "budget",
    has(year.statementLinks) && "statement links of members",
  ].filter(Boolean);
  if (others.length) lines.push(`Also: ${others.join(", ")}`);
  return lines;
}

/** "2025-2026", "FY 2025-26" and "2025 - 2026" all name the year "2025-2026". */
export function namesYear(typed: string, label: string): boolean {
  const plain = (s: string) => s.toLowerCase().replace(/^\s*fy\s*/, "").replace(/[\s–—/]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  const short = (s: string) => s.replace(/^(\d{4})-\d{2}(\d{2})$/, "$1-$2");
  return !!plain(typed) && short(plain(typed)) === short(plain(label));
}

/** The year a line of the activity log can put back: null for other lines, and for years deleted before it was kept. */
export function keptYear(entry: Pick<AuditEntry, "action" | "entity" | "entityId" | "before">): { id: string; label: string; record: Dict } | null {
  if (entry.action !== "delete" || entry.entity !== "year" || !entry.entityId) return null;
  const record = entry.before as Dict | null;
  if (!record || typeof record !== "object" || !record.societyId || !record.userId || !record.year) return null;
  return { id: entry.entityId, label: String(record.year), record };
}

/** What to write to put it back. The members' links were switched off for good, so they don't come back with it. */
export function putBackUpdates({ id, record }: { id: string; record: Dict }): Record<string, unknown> {
  const { statementLinks: _gone, ...year } = record;
  void _gone;
  return { [`financialYears/${id}`]: year };
}
