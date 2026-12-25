/**
 * The society's no-objection letter for one flat: to sell it, to take a loan
 * on it, to give it on rent, or for something else. It says what the official
 * one-page form says (Commissioner's circular of 1 January 2017): who asked
 * and when, whether the society's papers show a loan on the flat, what there
 * is no objection to, and that it rests on those papers only. What the member
 * owes is always said too, so that nobody can take the letter for proof that
 * nothing is owed.
 */
import { formatDate } from "@/lib/dateFormat";
import { resolutionText } from "@/lib/decisions";
import { formatMoney } from "@/lib/format";
import { formatMemberLocation } from "@/lib/memberDues";
import type { RunningInterest } from "@/lib/noDues";
import type { Paper, PaperLine } from "@/lib/paper";
import type { RegisterMember } from "@/lib/registers";
import { type SocietyProfile, isMaharashtra } from "@/lib/society";

export type Purpose = "sale" | "loan" | "rent" | "other";

/** What the letter can be for, and what is typed for it. */
export const PURPOSES: Array<{ key: Purpose; label: string; party: string }> = [
  { key: "sale", label: "Sale or transfer", party: "Buyer's name" },
  { key: "loan", label: "Loan from a bank", party: "Bank" },
  { key: "rent", label: "Giving on rent", party: "Tenant's name" },
  { key: "other", label: "Something else", party: "What the member asks for" },
];

/** The shares and a loan on the flat matter to a buyer or a bank only. */
export const isAboutTitle = (purpose: Purpose) => purpose === "sale" || purpose === "loan";

export interface NoObjection {
  society: SocietyProfile;
  member: RegisterMember;
  /** The member in whose name the shares of the flat are. */
  holder: RegisterMember | null;
  date: number;
  purpose: Purpose;
  /** The buyer, the bank or the tenant; for something else, what is asked for. */
  party: string;
  /** Of the loan asked for. */
  amount: number | null;
  askedOn: number | null;
  /** "later": urgent, so the committee confirms it at its next meeting. */
  decided: { no: string; date: number | null } | "later";
  /** The loan that the society's papers show on the flat; null: not looked up. */
  loan: { lender: string; amount: number | null } | "none" | null;
  /** On the day of the letter, below zero when paid in advance; null: not known. */
  owed: number | null;
  /** The part of it that the books charge only at the month's end. */
  interest?: RunningInterest | null;
  /** Another flat in the same name owes something: what is owed is said for this flat only. */
  thisFlatOnly?: boolean;
  conditions: string[];
}

const BLANK = "_".repeat(30);

const plusDays = (ms: number, days: number) => {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
};

/** Section 154B-27(3): the committee decides within 30 days, and the member is told within 15 days of that. */
export function timeLimits(askedOn: number, decidedOn?: number | null): { decide: number; tell: number } {
  const decide = plusDays(askedOn, 30);
  return { decide, tell: plusDays(decidedOn ?? decide, 15) };
}

const MATTERS: Array<[Purpose, RegExp]> = [
  ["sale", /\bsale|\bsell|transfer/i],
  ["loan", /loan|mortgage|\bbank/i],
  ["rent", /\brent|\blet\b|letting|licen[cs]e|tenant/i],
];

/** Did a resolution decide on a letter for this? One on a sale must never be named in a letter for a loan. */
export function decidesOn(purpose: Purpose, resolution: string): boolean {
  if (!/no[\s-]*objection|\bn\.?o\.?c\b/i.test(resolution)) return false;
  const matters = MATTERS.filter(([, words]) => words.test(resolution)).map(([key]) => key);
  return purpose === "other" ? !matters.length : matters.includes(purpose);
}

/** The conditions that usually go with such a letter. */
export function usualConditions(purpose: Purpose, loan: NoObjection["loan"]): string[] {
  switch (purpose) {
    case "sale":
      return [
        "Everything billed up to the day of the transfer is paid first.",
        "The transfer takes effect in the society's books when the buyer has applied, with the papers and fees, and is admitted as a member.",
        ...(loan && loan !== "none" ? ["The loan named above is repaid first, or the lender agrees in writing."] : []),
      ];
    case "loan":
      return [
        "What is owed to the society stays a charge on the member's shares while the loan runs.",
        "The bank tells the society in writing when the loan is given and when it is repaid.",
        "The society doesn't answer for the loan.",
        "If the bank sells the flat, the society's dues are paid first and the buyer applies to become a member.",
      ];
    case "rent":
      return [
        "Eight days before the tenant moves in, the society gets copies of the leave and licence agreement and of the intimation to the police.",
        "The flat is used only to live in, and the tenant keeps the society's rules.",
        "The member goes on paying the society's bills, with non-occupancy charges where the general body has fixed them.",
      ];
    case "other":
      return ["Any other permission that is needed is for the member to get.", "The member makes good any damage to the building."];
  }
}

/** The rule it is given under, said to the reader of the letter. */
const RULES: Record<Purpose, string> = {
  sale: "The Model bye-laws (no. 37) don't ask for such a letter on a sale or transfer; it is given because the member asked for it.",
  loan: "The Model bye-laws (no. 43) ask for the society's written permission to mortgage a flat, except for a loan to buy it; this letter gives it.",
  rent: "The Model bye-laws (no. 42) don't ask for the society's permission to let a flat, only that the society is told; this letter is given because the member asked for it.",
  other: "",
};

function saying({ purpose, party, amount, member }: NoObjection, flat: string): string {
  const { name } = member;
  // A buyer or tenant may not be found yet, and a gap in a signed letter could be filled with anybody.
  switch (purpose) {
    case "sale":
      return `The society has no objection to ${name} selling or transferring ${flat}, with its shares${party ? `, to ${party}` : ""}.`;
    case "loan":
      return `The society has no objection to ${name} mortgaging ${flat} to ${party || BLANK} for a loan${amount ? ` of ${formatMoney(amount)}` : ""}.`;
    case "rent":
      return `The society has no objection to ${name} giving ${flat} on leave and licence${party ? ` to ${party}` : ""}.`;
    case "other":
      return `The society has no objection to this, which ${name} asked for, for ${flat}: ${party || BLANK}`;
  }
}

/** The day of what is owed, and the flat when what is said is of this one only. */
function asOn({ member, date, thisFlatOnly }: NoObjection): string {
  const place = formatMemberLocation(member);
  return `${thisFlatOnly && place ? `for flat ${place} ` : ""}as on ${formatDate(date)}`;
}

function duesText(input: NoObjection): string {
  const { owed, interest, member } = input;
  if (owed === null) return "";
  if (owed >= 0.005)
    return `As per the society's books, ${member.name} owes the society ${formatMoney(owed)} ${asOn(input)}${interest ? `, with the interest of the month up to that day, which the books charge on ${formatDate(interest.chargedOn)}` : ""}. This letter holds only when that is paid.`;
  return `As per the society's books, ${member.name} owes the society nothing ${asOn(input)}${owed < -0.005 ? `; ${formatMoney(-owed)} is paid in advance` : ""}.`;
}

export function noObjection(input: NoObjection): Paper {
  const { society, member, holder, date, purpose, askedOn, decided, loan, conditions } = input;
  const place = formatMemberLocation(member);
  const shares = holder?.register;
  const numbers = shares?.shareFrom != null && shares.shareTo != null ? `nos. ${shares.shareFrom} to ${shares.shareTo}` : "";
  const inName = holder && holder.id !== member.id ? `, in the name of ${holder.name}` : "";
  const title = isAboutTitle(purpose);
  const dues = duesText(input);
  const rule = society.state && !isMaharashtra(society.state) ? "" : RULES[purpose];

  const lines: PaperLine[] = [
    {
      kind: "facts",
      rows: [
        ["Outward no.", ""],
        ["Member", member.name],
        ["No. in the register of members", `${member.register?.memberNo ?? ""}`],
        ["Flat", place],
        ...(title || shares?.shareCertificateNo ? [["Share certificate no.", shares?.shareCertificateNo ? `${shares.shareCertificateNo}${inName}` : ""] as [string, string]] : []),
        ...(title || shares?.shares ? [["Shares", shares?.shares ? [`${shares.shares}`, numbers || `nos. ${"_".repeat(10)} to ${"_".repeat(10)}`].join(", ") : ""] as [string, string]] : []),
        ["Asked for on", askedOn ? formatDate(askedOn) : ""],
      ],
    },
    { kind: "text", bold: true, text: saying(input, place ? `flat ${place}` : "the flat") },
    {
      kind: "text",
      text: [
        decided === "later"
          ? "The Chairman and the Secretary give this letter because it is urgent; the managing committee confirms it at its next meeting."
          : `The managing committee decided this by ${resolutionText(decided)}.`,
        rule,
      ]
        .filter(Boolean)
        .join(" "),
    },
  ];
  if (title) {
    if (loan === null) lines.push({ kind: "fill", label: "Loan on the flat in the society's papers (lender and amount, or “none”):" });
    else if (loan === "none") lines.push({ kind: "text", text: "The society's papers show no loan on this flat." });
    else lines.push({ kind: "text", text: `The society's papers show a loan on this flat: ${loan.lender || BLANK}, ${loan.amount ? formatMoney(loan.amount) : `₹${"_".repeat(12)}`}.` });
  }
  lines.push(dues ? { kind: "text", text: dues } : { kind: "fill", label: `Owed to the society ${asOn(input)} (₹):` });
  if (conditions.length) lines.push({ kind: "heading", text: "Conditions" }, { kind: "list", numbered: true, items: conditions });
  lines.push(
    { kind: "text", small: true, text: "Given on what the member told the society and on the papers that the society holds. It is not proof of title to the flat." },
    { kind: "sign", places: [{ above: [`For ${society.name || "the society"}`], name: "Secretary", below: [] }, "Chairman", "Seal of the society"] },
  );
  return { society, title: "No-objection letter", subtitle: `Date: ${formatDate(date)}`, lines };
}
