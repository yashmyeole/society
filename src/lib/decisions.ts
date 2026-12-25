/** What a meeting decided about one member, so that a letter can name the resolution it rests on. */
import { type DuesMember, startOfDay } from "@/lib/memberDues";
import { formatDate } from "@/lib/dateFormat";
import type { Meeting, MeetingKind } from "@/lib/societyRecords";

export interface Decided {
  no: string;
  date: number;
  /** As it was adopted. */
  text: string;
  place: string;
}

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Is the member named, or their flat: "A-101", "A 101", "flat no. 101"? */
export function isAbout(text: string, member: DuesMember): boolean {
  const name = member.name.trim().toLowerCase();
  if (name && text.toLowerCase().includes(name)) return true;
  const [wing, flat] = [member.wing, member.flatNumber].map((s) => escaped((s || "").trim()));
  return !!flat && new RegExp(wing ? `(^|\\W)${wing}[\\s/-]*${flat}(?!\\w)` : `flat\\D{0,5}${flat}(?!\\w)`, "i").test(text);
}

/** To recover dues through the Registrar? */
export const isToRecover = (text: string): boolean => /recover|154B-29|Y-6/i.test(text);

/** Dues given up: the opposite of recovering them, though it can say "can't be recovered". */
const GIVES_UP = /\bwrit(e|es|ing|ten)[\s-]*off\b|\b(write|writing|wrote)\b[^.;]{0,40}\boff\b|\bcan(\s?not|['’]?t) be recovered\b|\bnot (to recover|recoverable)\b|\b(ir|un)recoverable\b/i;

/**
 * The latest resolution on a matter that names the member or the flat, from
 * one day to another: one from before `from` was about something else, or
 * about an earlier owner.
 */
export function decisionOn(
  meetings: Meeting[],
  kinds: MeetingKind[],
  isMatter: (text: string) => boolean,
  member: DuesMember,
  { from, until }: { from: number; until: number },
): Decided | null {
  // Once the flat is sold, its number alone can mean the new owner.
  const aboutMember = (d: Decided) => isAbout(d.text, member.exitDate && d.date >= member.exitDate ? { ...member, flatNumber: "" } : member);
  const found = [...meetings]
    .sort((a, b) => b.date - a.date)
    .flatMap((m) =>
      kinds.includes(m.kind) && m.date > 0 && startOfDay(m.date) >= startOfDay(from) && startOfDay(m.date) <= until
        ? m.decisions.map((d) => ({ no: d.no.trim(), text: d.text.trim(), date: m.date, place: m.place }))
        : [],
    )
    .find((d) => isMatter(d.text) && !GIVES_UP.test(d.text) && aboutMember(d));
  return found || null;
}

/** "resolution no. 4 of 20/01/2026"; what isn't known is a line to write on. */
export const resolutionText = (d: { no: string; date: number | null } | null | undefined): string => `resolution no. ${d?.no || "________"} of ${d?.date ? formatDate(d.date) : "______________"}`;
