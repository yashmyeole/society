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
