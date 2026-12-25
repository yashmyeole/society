/**
 * Notes to a year's accounts, printed after the balance sheet: how the
 * accounts are kept, and what the figures alone don't say (a claim against
 * the society, a building that isn't conveyed yet). Contingent liabilities
 * are among the lists an auditor always asks for. One note to a line, kept
 * with the year.
 */
import type { AccountsResult, ChartConfig } from "@/lib/accounts";
import { type RatesOfYear, assetRegister } from "@/lib/assets";
import type { ExcelTable } from "@/lib/tableExcel";

/** financialYears/{id}/accountNotes: one note on each line. */
export const noteLines = (text: unknown): string[] =>
  String(text ?? "")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);

/** Sentences to choose from. Those about assets and deposits only where the society has some. */
export function readyNotes(accounts: AccountsResult, chart: ChartConfig, rates?: RatesOfYear): string[] {
  const has = (account: string) => (accounts.balances.get(account)?.closing || 0) > 0.004;
  return [
    "The accounts are kept on the accrual basis: charges and expenses are counted in the year they belong to, whether or not the money moved in it.",
    ...(assetRegister(accounts, chart, rates).some((a) => a.rate > 0)
      ? ["Fixed assets are shown at last year's value with what was bought this year, less depreciation on the written-down value."]
      : []),
    ...(has("investments")
      ? [
          has("accruedIncome")
            ? "Interest on fixed deposits is counted in the year it is earned, whether or not the bank has paid it."
            : "Interest on fixed deposits is counted when the bank pays it or adds it to the deposit.",
        ]
      : []),
    "There are no contingent liabilities: no claim against the society is known that is not in these accounts.",
    "Balances of members, suppliers and others are as in the society's books and are subject to their confirmation.",
    "The land and building have not been conveyed to the society yet.",
    "The society has no permanent staff, so nothing is set aside for gratuity or leave.",
    "Last year's figures are grouped the same way as this year's, so that the two can be compared.",
  ];
}

/** Puts a ready sentence among the notes, or takes it out again; the other lines stay as they were typed. */
export function toggleNote(text: string, note: string): string {
  const lines = noteLines(text);
  return (lines.includes(note) ? lines.filter((line) => line !== note) : [...lines, note]).join("\n");
}

/** The notes for Word and Excel, signed like the statements. */
export function notesTable(notes: string[], title: string[], signatures: ExcelTable["signatures"]): ExcelTable | null {
  if (!notes.length) return null;
  return {
    sheet: "Notes",
    title,
    columns: [
      { header: "No.", width: 6 },
      { header: "Notes to the accounts", width: 100 },
    ],
    rows: notes.map((note, i) => [String(i + 1), note]),
    signatures,
  };
}
