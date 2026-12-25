/**
 * Format date to dd/mm/yyyy format
 */
export function formatDate(date: Date | number): string {
  const d = new Date(date);
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const year = d.getFullYear();
  return `${day}/${month}/${year}`;
}

/**
 * Parse a dd/mm/yyyy string to a local-midnight timestamp, or null.
 */
export function parseDDMMYYYY(ddmmyyyy: string): number | null {
  const parts = (ddmmyyyy || "").split("/");
  if (parts.length !== 3) return null;
  const [day, month, year] = parts.map((p) => parseInt(p, 10));
  if (!day || !month || !year) return null;
  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date.getTime();
}

/**
 * A date while it is being typed. The slashes come by themselves
 * ("10062025"), and a dash, dot or space counts as one. Where the cursor is
 * in the middle, a part is being corrected: the rest stays where it is.
 */
export function typedDate(text: string, cursor: number = text.length): string {
  if (cursor < text.length) {
    const kept = text.replace(/[^\d/]/g, "");
    // A slash typed before the one that is there.
    return kept.split("/").length > 3 ? kept.replace("//", "/") : kept;
  }
  if (/\d/.test(text) && /^\d{0,2}\/\d{0,2}\/\d{0,4}$/.test(text)) return text;
  const iso = text.trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const parts = ["", "", ""];
  let at = 0;
  for (const ch of text) {
    if (/\d/.test(ch)) {
      if (at < 2 && parts[at].length === 2) at++;
      if (parts[at].length < (at === 2 ? 4 : 2)) parts[at] += ch;
    } else if (/[/.\-\s]/.test(ch) && at < 2 && parts[at]) at++;
  }
  return parts.slice(0, at + 1).join("/");
}

/**
 * What a typed date is short of: "5/4/25" is 05/04/2025, and within a
 * financial year the day and month are enough ("5/4"). Anything that isn't a
 * date stays as it was typed.
 */
export function completeDate(text: string, range?: { start: number; end: number } | null, now: Date = new Date()): string {
  const m =
    text.trim().match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{0,4}))?$/) ||
    // A slash was rubbed out: "1712/2025".
    text.trim().match(/^(\d{2})\/?(\d{2})\/?(\d{4})$/);
  if (!m) return text;
  const [day, month] = [Number(m[1]), Number(m[2])];
  let year = Number(m[3] || NaN);
  if (!m[3]) {
    if (!range) return text;
    const first = new Date(range.start);
    year = first.getFullYear() + (month < first.getMonth() + 1 ? 1 : 0);
  } else if (m[3].length === 2) {
    // Up to twenty years ahead for a deposit's end, else the last century.
    year += year <= (now.getFullYear() % 100) + 20 ? 2000 : 1900;
  } else if (m[3].length !== 4) return text;
  const full = `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/${year}`;
  return parseDDMMYYYY(full) === null ? text : full;
}

/**
 * Convert dd/mm/yyyy string to YYYY-MM-DD format for HTML date input
 */
export function convertToDateInputFormat(ddmmyyyy: string): string {
  if (!ddmmyyyy) return "";
  const parts = ddmmyyyy.split("/");
  if (parts.length !== 3) return "";
  const [day, month, year] = parts;
  return `${year}-${month}-${day}`;
}

/**
 * Convert YYYY-MM-DD format (from HTML date input) to dd/mm/yyyy string
 */
export function convertFromDateInputFormat(yyyymmdd: string): string {
  if (!yyyymmdd) return "";
  const parts = yyyymmdd.split("-");
  if (parts.length !== 3) return "";
  const [year, month, day] = parts;
  return `${day}/${month}/${year}`;
}
