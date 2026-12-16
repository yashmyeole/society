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

export const isCurrent = (m: RegisterMember, on: number) =>
  (!m.joinDate || m.joinDate <= on) && (!m.exitDate || m.exitDate > on);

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
