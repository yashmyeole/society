/**
 * The members a locked year was printed with. Members belong to the society
 * and go on changing (sold flats, corrected dates, new members); the audited
 * accounts must not. So the list is kept with the lock, in
 * financialYears/{id}/chartSnapshot/audited/members, and every page of the
 * year reads it from there. Years locked before this have no such list and
 * go on reading the society's members.
 */
import type { TransferBalanceMode } from "@/lib/memberDues";
import type { MemberRegister } from "@/lib/registers";

/** What the lists of a year print from the registers. */
const REGISTER_FIELDS = ["memberNo", "address", "shareCertificateNo", "shareFrom", "shareTo", "shares", "shareValue", "shareIssuedOn"] as const;

export interface LockedMember {
  name?: string;
  wing?: string;
  flatNumber?: string;
  joinDate?: number | null;
  exitDate?: number | null;
  previousMemberId?: string | null;
  nextMemberId?: string | null;
  transferBalance?: TransferBalanceMode | null;
  register?: Pick<MemberRegister, (typeof REGISTER_FIELDS)[number]> | null;
}

export type LockedMembers = Record<string, LockedMember>;

interface YearWithLock {
  lock?: unknown;
  chartSnapshot?: { audited?: { members?: LockedMembers | null } | null } | null;
}

const registerPart = (register: MemberRegister | null | undefined) =>
  Object.fromEntries(REGISTER_FIELDS.map((f) => [f, register?.[f] ?? null])) as Pick<MemberRegister, (typeof REGISTER_FIELDS)[number]>;

/** What is stored of each member when a year is locked. */
export const membersToLock = (members: Array<LockedMember & { id: string }>): LockedMembers =>
  Object.fromEntries(
    members.map((m) => [
      m.id,
      {
        name: m.name || "",
        wing: m.wing || "",
        flatNumber: m.flatNumber || "",
        joinDate: m.joinDate ?? null,
        exitDate: m.exitDate ?? null,
        previousMemberId: m.previousMemberId ?? null,
        nextMemberId: m.nextMemberId ?? null,
        transferBalance: m.transferBalance ?? null,
        register: registerPart(m.register),
      },
    ]),
  );

/** The list kept with a locked year; null for other years, and for years locked before it was kept. */
export const lockedList = (year: YearWithLock | null | undefined): LockedMembers | null =>
  year?.lock ? year.chartSnapshot?.audited?.members || null : null;

/**
 * The members of a year: as they were when it was locked, else the society's.
 * Phone and e-mail are today's: they only say where a paper is sent.
 */
export function membersOfYear<T extends { id: string }>(year: YearWithLock | null | undefined, members: T[]): T[] {
  const locked = lockedList(year);
  if (!locked) return members;
  const today = new Map(members.map((m) => [m.id, m as T & { register?: MemberRegister | null }]));
  return Object.entries(locked).map(([id, m]) => {
    const now = today.get(id);
    return {
      contactNumber: "",
      ...now,
      id,
      name: m.name || "",
      wing: m.wing || "",
      flatNumber: m.flatNumber || "",
      // The database leaves out what is empty.
      joinDate: m.joinDate ?? null,
      exitDate: m.exitDate ?? null,
      previousMemberId: m.previousMemberId ?? null,
      nextMemberId: m.nextMemberId ?? null,
      transferBalance: m.transferBalance ?? null,
      register: { ...now?.register, ...registerPart(m.register) },
    } as unknown as T;
  });
}
