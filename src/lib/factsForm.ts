/**
 * The form "Facts about the society" (FactsDialog.tsx): what its boxes show,
 * and what is stored of them. Dates are typed as dd/mm/yyyy and stored as
 * numbers, amounts are typed with or without commas, and an empty box is
 * stored as nothing.
 */
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { FACT_GROUPS, type FactField, type SocietyFacts } from "@/lib/societyRecords";

const FIELDS: FactField[] = FACT_GROUPS.flatMap((g) => g.fields);

const isEmpty = (value: unknown) => value === null || value === undefined || value === "";

/** As stored → as it stands in the boxes. */
export const typedFacts = (facts: SocietyFacts): Record<string, string> =>
  Object.fromEntries(
    FIELDS.map(({ key, kind }) => {
      const value = facts[key];
      if (isEmpty(value)) return [key, ""];
      if (kind === "date") return [key, formatDate(Number(value))];
      if (kind === "money" || kind === "number") return [key, Number(value).toLocaleString("en-IN", { maximumFractionDigits: 2 })];
      return [key, String(value)];
    }),
  );

function stored(kind: FactField["kind"], typed: string): string | number | null | undefined {
  const text = typed.trim();
  if (!text) return null;
  if (kind === "date") return parseDDMMYYYY(text) ?? undefined;
  if (kind !== "money" && kind !== "number") return text;
  const figure = Number(text.replace(/[₹,\s]/g, ""));
  return Number.isFinite(figure) && figure >= 0 ? figure : undefined;
}

/**
 * As typed → as stored, with what is wrong by field. The rest of `before`
 * (anything the form doesn't know) stays.
 */
export function readFacts(form: Record<string, string>, before: SocietyFacts = {}): { facts: SocietyFacts; problems: Record<string, string> } {
  const facts: SocietyFacts = { ...before };
  const problems: Record<string, string> = {};
  FIELDS.forEach(({ key, kind }) => {
    const value = stored(kind, form[key] || "");
    if (value === undefined) problems[key] = kind === "date" ? "Write it as day/month/year, for example 15/07/2026." : "Write it in figures, for example 12,50,000.";
    else facts[key] = value;
  });
  return { facts, problems };
}

/** How many of the boxes are filled in. */
export const factsFilled = (facts: SocietyFacts): { filled: number; of: number } => ({
  filled: FIELDS.filter(({ key }) => !isEmpty(facts[key])).length,
  of: FIELDS.length,
});
