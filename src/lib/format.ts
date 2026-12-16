const inr = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** 123456.5 -> "1,23,456.50" (Indian digit grouping). */
export function formatAmount(value: number): string {
  return inr.format(Number.isFinite(value) ? value : 0);
}

/** 123456.5 -> "₹1,23,456.50"; -500 -> "-₹500.00". */
export function formatMoney(value: number): string {
  const n = Number.isFinite(value) ? value : 0;
  return `${n < 0 ? "-" : ""}₹${inr.format(Math.abs(n))}`;
}

/** Financial year label that follows "2025-2026" / "2025-26". */
export function nextFinancialYearLabel(labels: string[]): string {
  const starts = labels
    .map((l) => Number(l.match(/(\d{4})/)?.[1]))
    .filter((n) => Number.isFinite(n) && n > 0);
  const now = new Date();
  // Indian FY starts in April
  const currentStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  const start = starts.length ? Math.max(...starts) + 1 : currentStart;
  return `${start}-${start + 1}`;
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
