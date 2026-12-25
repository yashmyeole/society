/**
 * Statutory registers of a housing society (Maharashtra bye-laws and the
 * MCS Rules; other states keep similar ones): "I" register of members,
 * "J" list of members, share register and nominations. Details are kept on
 * each member: members/{id}/register.
 */

export interface Nominee {
  name: string;
  relation?: string;
  /** Per cent of the member's interest. */
  share?: number | null;
  address?: string;
}

export interface MemberRegister {
  /** The member's own number in the I register: given once, printed every year. */
  memberNo?: number | null;
  admissionDate?: number | null;
  entranceFee?: number | null;
  address?: string;
  occupation?: string;
  ageAtAdmission?: number | null;
  shareCertificateNo?: string;
  /** Distinctive numbers of the shares. */
  shareFrom?: number | null;
  shareTo?: number | null;
  shares?: number | null;
  /** Total face value of the shares (₹). */
  shareValue?: number | null;
  shareIssuedOn?: number | null;
  nominees?: Nominee[];
  nominatedOn?: number | null;
  /** Date the committee recorded the nomination. */
  nominationRecordedOn?: number | null;
  cessationReason?: string;
  remarks?: string;
}

export const CESSATION_REASONS = ["Transfer of flat", "Death", "Resignation", "Expulsion", "Other"];

export interface RegisterMember {
  id: string;
  name: string;
  wing?: string;
  flatNumber?: string;
  joinDate?: number | null;
  exitDate?: number | null;
  previousMemberId?: string | null;
  nextMemberId?: string | null;
  register?: MemberRegister | null;
}

/** Admission date: as recorded, else the day the member's flat was taken over. */
export const admissionOf = (m: RegisterMember) => m.register?.admissionDate ?? m.joinDate ?? null;

export const isCurrent = (m: Pick<RegisterMember, "joinDate" | "exitDate">, on: number) =>
  (!m.joinDate || m.joinDate <= on) && (!m.exitDate || m.exitDate > on);

type ShareHolder = Pick<RegisterMember, "joinDate" | "exitDate" | "register"> & Partial<Pick<RegisterMember, "id" | "nextMemberId">>;

/** Sold the flat, and the shares aren't entered for a later owner yet: they are still in this member's name. */
export function sharesStillHeld<T extends ShareHolder>(m: T, members: T[], on: number): boolean {
  if (!(Number(m.register?.shares) > 0) || !m.exitDate || m.exitDate > on) return false;
  let next = m.nextMemberId;
  for (let i = 0; next && i < members.length; i++) {
    const owner = members.find((x) => x.id === next);
    if (!owner || Number(owner.register?.shares) > 0) return false;
    if (isCurrent(owner, on)) return true;
    next = owner.nextMemberId;
  }
  return false;
}

/**
 * The shares held on a day, their value together, and the value of one when
 * it is the same for all. `asLocked`: a year locked before shares stayed with
 * the seller until they are passed on; it keeps what it was printed with.
 */
export function sharesHeld(members: ShareHolder[], on: number, asLocked = false): { shares: number; value: number; face: number | null } {
  const held = members.filter((m) => Number(m.register?.shares) > 0 && (isCurrent(m, on) || (!asLocked && sharesStillHeld(m, members, on))));
  const sum = (key: "shares" | "shareValue") => Math.round(held.reduce((s, m) => s + (Number(m.register?.[key]) || 0), 0) * 100) / 100;
  const faces = new Set(held.map((m) => Math.round(((Number(m.register?.shareValue) || 0) / Number(m.register?.shares)) * 100) / 100));
  return { shares: sum("shares"), value: sum("shareValue"), face: faces.size === 1 ? [...faces][0] : null };
}

/** The certificate and shares that go to the new owner with the flat. */
export function sharesPassedOn(register: MemberRegister | null | undefined): MemberRegister | null {
  if (!register?.shareCertificateNo && !register?.shares) return null;
  const { shareCertificateNo, shareFrom, shareTo, shares, shareValue, shareIssuedOn } = register;
  return { shareCertificateNo, shareFrom: shareFrom ?? null, shareTo: shareTo ?? null, shares: shares ?? null, shareValue: shareValue ?? null, shareIssuedOn: shareIssuedOn ?? null };
}

/** Whose name the shares of a member's flat are in: the member's own, or an earlier owner's when they weren't passed on. */
export function sharesOfFlat<T extends RegisterMember>(member: T, members: T[]): T | null {
  let m: T | undefined = member;
  for (let i = 0; m && i <= members.length; i++) {
    if (sharesPassedOn(m.register)) return m;
    const before: string | null | undefined = m.previousMemberId;
    m = before ? members.find((x) => x.id === before) : undefined;
  }
  return null;
}

/** "certificate 2, nos. 11–20, 10 shares" */
export const sharesText = (r: MemberRegister | null | undefined): string =>
  [
    r?.shareCertificateNo && `certificate ${r.shareCertificateNo}`,
    r?.shareFrom != null && `nos. ${r.shareFrom}–${r.shareTo ?? r.shareFrom}`,
    r?.shares && `${r.shares} share${r.shares === 1 ? "" : "s"}`,
  ]
    .filter(Boolean)
    .join(", ");

const numberOf = (m: Pick<RegisterMember, "register">) => Number(m.register?.memberNo) || 0;

/** The next number of the I register; null while the society hasn't given its members numbers. */
export function nextMemberNo(members: Array<Pick<RegisterMember, "register">>): number | null {
  const last = Math.max(0, ...members.map(numberOf));
  return last ? last + 1 : null;
}

/**
 * In the order of the I register: by number, then by the day of admission.
 * Members without any date were there before the ones who joined on a day the
 * app knows ("Member since", a sale), but after the dates typed in the register.
 */
export function inRegisterOrder<T extends RegisterMember>(members: T[]): T[] {
  const place = (m: T) => [m.wing, m.flatNumber].filter(Boolean).join(" - ");
  const group = (m: T) => (m.joinDate ? 2 : admissionOf(m) != null ? 0 : 1);
  return [...members].sort(
    (a, b) =>
      (numberOf(a) || Infinity) - (numberOf(b) || Infinity) ||
      group(a) - group(b) ||
      (admissionOf(a) ?? 0) - (admissionOf(b) ?? 0) ||
      place(a).localeCompare(place(b), "en", { numeric: true }) ||
      a.name.localeCompare(b.name),
  );
}

/** Numbers for the members who have none, after those already given, in the order of the register. */
export function memberNosToGive(members: RegisterMember[]): Array<{ id: string; memberNo: number }> {
  const first = nextMemberNo(members) ?? 1;
  return inRegisterOrder(members)
    .filter((m) => !numberOf(m))
    .map((m, i) => ({ id: m.id, memberNo: first + i }));
}

export function cessationReason(m: RegisterMember): string {
  if (!m.exitDate) return "";
  return m.register?.cessationReason || (m.nextMemberId ? "Transfer of flat" : "");
}

/** Problems with a member's register details, or "" when fine. */
export function checkRegister(r: MemberRegister): string {
  if (r.shareFrom != null && r.shareTo != null) {
    if (r.shareTo < r.shareFrom) return "The last distinctive number is before the first.";
    if (r.shares != null && r.shares !== r.shareTo - r.shareFrom + 1) {
      return `Distinctive numbers ${r.shareFrom}–${r.shareTo} make ${r.shareTo - r.shareFrom + 1} shares, not ${r.shares}.`;
    }
  }
  const nominees = (r.nominees || []).filter((n) => n.name.trim());
  const withShare = nominees.filter((n) => n.share != null);
  if (nominees.length > 1 && withShare.length === nominees.length) {
    const total = withShare.reduce((s, n) => s + (Number(n.share) || 0), 0);
    if (Math.abs(total - 100) > 0.01) return `The nominees' shares add up to ${total}%, not 100%.`;
  }
  if (r.ageAtAdmission != null && (r.ageAtAdmission < 18 || r.ageAtAdmission > 120)) {
    return "Age at admission looks wrong (a member must be an adult).";
  }
  return "";
}

/** Shares held by more than one member at the same time. */
export function overlappingShares(members: RegisterMember[]): Array<[RegisterMember, RegisterMember]> {
  const holders = members.filter((m) => m.register?.shareFrom != null && m.register?.shareTo != null);
  const byId = new Map(members.map((m) => [m.id, m]));
  // A buyer takes over the seller's certificate, also down a chain of sales.
  const passesTo = (from: RegisterMember, to: RegisterMember) => {
    let m: RegisterMember | undefined = from;
    for (let i = 0; m?.nextMemberId && i < members.length; i++) {
      if (m.nextMemberId === to.id) return true;
      m = byId.get(m.nextMemberId);
    }
    return false;
  };
  const out: Array<[RegisterMember, RegisterMember]> = [];
  holders.forEach((a, i) =>
    holders.slice(i + 1).forEach((b) => {
      const ra = a.register as MemberRegister;
      const rb = b.register as MemberRegister;
      const overlap = (ra.shareFrom as number) <= (rb.shareTo as number) && (rb.shareFrom as number) <= (ra.shareTo as number);
      if (overlap && !passesTo(a, b) && !passesTo(b, a)) out.push([a, b]);
    }),
  );
  return out;
}
