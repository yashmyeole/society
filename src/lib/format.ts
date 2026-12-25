const inr = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** 123456.5 -> "1,23,456.50" (Indian digit grouping). */
export function formatAmount(value: number): string {
  // Never "-0.00".
  return inr.format(Number.isFinite(value) && Math.abs(value) >= 0.005 ? value : 0);
}

/** 123456.5 -> "₹1,23,456.50"; -500 -> "-₹500.00". */
export function formatMoney(value: number): string {
  const n = Number.isFinite(value) && Math.abs(value) >= 0.005 ? value : 0;
  return `${n < 0 ? "-" : ""}₹${inr.format(Math.abs(n))}`;
}

/** The words alone, small, to compare names: "Sample Bank, Main Rd." and "sample bank main rd" are the same. In every script. */
export const plainWords = (text: string | null | undefined): string => (text || "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();

/** The oldest financial year that can be added starts in this year. */
export const FIRST_FINANCIAL_YEAR = 1990;

const startYear = (label: string) => Number(label.match(/(\d{4})/)?.[1]) || 0;

/** Every financial year (April to March) there is to add, this year's first, back to 1990-1991. */
export function financialYearChoices(labels: string[], now = new Date()): Array<{ label: string; added: boolean }> {
  const added = new Set(labels.map(startYear));
  const current = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return Array.from({ length: Math.max(current - FIRST_FINANCIAL_YEAR + 1, 0) }, (_, i) => current - i).map((start) => ({
    label: `${start}-${start + 1}`,
    added: added.has(start),
  }));
}

/** The year to offer first: the one after the society's latest, else the latest it doesn't have. "" when it has them all. */
export function nextFinancialYearLabel(labels: string[], now = new Date()): string {
  const choices = financialYearChoices(labels, now);
  const next = Math.max(0, ...labels.map(startYear)) + 1;
  return (choices.find((c) => startYear(c.label) === next && !c.added) || choices.find((c) => !c.added))?.label || "";
}

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
  "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number): string {
  if (n < 20) return ONES[n];
  return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function belowThousand(n: number): string {
  const hundred = Math.floor(n / 100);
  const rest = n % 100;
  return [hundred ? `${ONES[hundred]} Hundred` : "", rest ? belowHundred(rest) : ""]
    .filter(Boolean)
    .join(" ");
}

/** Whole number in words, Indian system: 1,23,45,678 -> "One Crore Twenty Three Lakh …". */
export function numberInWords(value: number): string {
  let n = Math.floor(Math.abs(value));
  if (n === 0) return "Zero";
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7);
  n %= 1e7;
  const lakh = Math.floor(n / 1e5);
  n %= 1e5;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) parts.push(`${numberInWords(crore)} Crore`);
  if (lakh) parts.push(`${belowHundred(lakh)} Lakh`);
  if (thousand) parts.push(`${belowHundred(thousand)} Thousand`);
  if (n) parts.push(belowThousand(n));
  return parts.join(" ");
}

/** 1250.5 -> "Rupees One Thousand Two Hundred Fifty and Fifty Paise Only". */
export function amountInWords(value: number): string {
  const n = Math.round(Math.abs(Number.isFinite(value) ? value : 0) * 100);
  const rupees = Math.floor(n / 100);
  const paise = n % 100;
  const words = `Rupees ${numberInWords(rupees)}`;
  return `${words}${paise ? ` and ${belowHundred(paise)} Paise` : ""} Only`;
}

/** 1250 -> "₹1,250"; keeps paise only when there are any. */
export function formatMoneyShort(value: number): string {
  const n = Number.isFinite(value) ? value : 0;
  const whole = Math.abs(n - Math.round(n)) < 0.005;
  return whole
    ? `${n < 0 ? "-" : ""}₹${Math.round(Math.abs(n)).toLocaleString("en-IN")}`
    : formatMoney(n);
}

/** "April 2025" for a timestamp. */
export function monthName(ms: number): string {
  return new Date(ms).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
}

/** "2025-2026" → "2024-2025", "2025-26" → "2024-25". */
export function yearLabelBefore(label: string): string {
  const [, first, between, second] = label.match(/(\d{4})(\D+)(\d{2,4})/) || [];
  if (first) return `${Number(first) - 1}${between}${String(Number(second) - 1).padStart(second.length, "0")}`;
  const start = Number(label.match(/\d{4}/)?.[0]);
  return start ? `${start - 1}-${start}` : "Last year";
}
