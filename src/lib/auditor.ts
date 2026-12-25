/**
 * Who audited a year's accounts, kept with the year and printed where the
 * auditor signs the three statements: the name with the membership or panel
 * number, the firm, the UDIN and the date. The Registrar's panel lists
 * auditors by that number, and a chartered accountant's certificate needs
 * the UDIN. Everything is optional: without it "Auditor" stands there.
 */
import { formatDate } from "@/lib/dateFormat";

/** financialYears/{id}/auditor */
export interface AuditorDetails {
  firm: string;
  /** Registration number of the firm. */
  firmNo: string;
  name: string;
  /** "Chartered Accountant", "Government Certified Auditor" … */
  capacity: string;
  /** Membership number, or the number on the Registrar's panel. */
  number: string;
  udin: string;
  place: string;
  date: number | null;
}

export const CHARTERED = "Chartered Accountant";
export const CAPACITIES = [CHARTERED, "Government Certified Auditor", "Departmental Auditor"];

const TEXTS = ["firm", "firmNo", "name", "capacity", "number", "udin", "place"] as const;

/** As typed or as stored; null when nothing is filled in. */
export function auditorDetails(raw: Partial<Record<keyof AuditorDetails, unknown>> | null | undefined): AuditorDetails | null {
  const text = (key: (typeof TEXTS)[number]) => String(raw?.[key] ?? "").trim();
  const details: AuditorDetails = {
    firm: text("firm"),
    firmNo: text("firmNo"),
    name: text("name"),
    capacity: text("capacity"),
    number: text("number"),
    udin: text("udin").replace(/\s+/g, "").toUpperCase(),
    place: text("place"),
    date: Number(raw?.date) || null,
  };
  return TEXTS.some((key) => details[key]) || details.date ? details : null;
}

/** They say who the auditor is, and not only when the report was signed. */
export const namesAuditor = (details: AuditorDetails | null | undefined): boolean => !!(details?.name || details?.firm);

/** A UDIN is the year, the member's six digits, and ten letters or digits: 18 in all. */
export const udinProblem = (udin: string): string =>
  !udin || /^\d{8}[A-Z0-9]{10}$/.test(udin) ? "" : `A UDIN has 18 letters and digits and starts with 8 digits; this one has ${udin.length}.`;

/** The lines above and below where the auditor signs. */
export function auditorLines(details: AuditorDetails | null): { above: string[]; name: string; below: string[] } {
  if (!details) return { above: [], name: "Auditor", below: [] };
  const { firm, firmNo, name, capacity, number, udin, place, date } = details;
  // "Panel no. 7" is printed as it was typed; a number alone is told what it is.
  const numbered = number && (/[a-z]{2}/i.test(number) ? number : `${capacity === CHARTERED ? "Membership no." : "Panel no."} ${number}`);
  return {
    above: [date ? "As per our report of even date" : "", firm && `For ${firm}`, firmNo && `Firm regn. no. ${firmNo}`].filter(Boolean),
    name: name || capacity || "Auditor",
    below: [name ? capacity || "Auditor" : "", numbered, udin && `UDIN ${udin}`, [place, date ? formatDate(date) : ""].filter(Boolean).join(", ")].filter(Boolean),
  };
}
