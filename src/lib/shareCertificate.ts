/**
 * Share certificates, all from the registers. When a flat is sold, the society
 * writes the transfer on the back of the same certificate: it doesn't issue a
 * new one. So the front has the holder on the day of issue, and everybody who
 * got the shares after that is a line of the record of transfers.
 */
import { startOfDay } from "@/lib/memberDues";
import { type MemberRegister, type RegisterMember, admissionOf, isCurrent, sharesPassedOn, sharesStillHeld } from "@/lib/registers";

export interface ShareTransfer {
  date: number | null;
  /** Their numbers in the register of members. */
  from: number | null;
  to: number | null;
  name: string;
}

export interface ShareCertificate {
  certificateNo: string;
  /** On the front: the holder on the day of issue; "" when the books don't know who that was. */
  name: string;
  memberNo: number | null;
  /** Who has the shares now. */
  holder: RegisterMember;
  shares: number | null;
  /** Value of one share. */
  face: number | null;
  from: number | null;
  to: number | null;
  paid: number | null;
  issuedOn: number | null;
  transfers: ShareTransfer[];
}

/** The members in whose name shares are on a day; also one who sold the flat, until the shares are passed on. In the order of the certificates. */
export function shareHolders<T extends RegisterMember>(members: T[], on: number): T[] {
  const no = (m: T) => m.register?.shareCertificateNo?.trim() || "";
  return members
    .filter((m) => sharesPassedOn(m.register) && (isCurrent(m, on) || sharesStillHeld(m, members, on)))
    .sort((a, b) => Number(!no(a)) - Number(!no(b)) || no(a).localeCompare(no(b), "en", { numeric: true }));
}

/** Nothing in the two registers says that these are different certificates. */
function sameCertificate(a: MemberRegister, b: MemberRegister): boolean {
  const differ = (x: string | number | null | undefined, y: string | number | null | undefined) => !!x && !!y && `${x}`.trim() !== `${y}`.trim();
  return !differ(a.shareCertificateNo, b.shareCertificateNo) && !differ(a.shareFrom, b.shareFrom);
}

/** The certificate of a member who holds shares. `authorisedFace`: the value of a share that the bye-laws name. */
export function shareCertificate(holder: RegisterMember, members: RegisterMember[], authorisedFace?: number | null): ShareCertificate {
  const r = holder.register || {};
  const issuedOn = r.shareIssuedOn ?? null;

  // Everybody who had this certificate, the first one first.
  const owners = [holder];
  let m = members.find((x) => x.id === holder.previousMemberId);
  for (let i = 1; m && i < members.length; i++) {
    const owner: RegisterMember = m;
    if (sharesPassedOn(owner.register)) {
      const soldBefore = issuedOn !== null && !!owner.exitDate && startOfDay(owner.exitDate) <= issuedOn;
      if (soldBefore || !sameCertificate(owner.register || {}, r)) break;
      owners.unshift(owner);
    }
    m = members.find((x) => x.id === owner.previousMemberId);
  }
  // Issued before the first owner the books know: somebody else was the first.
  const since = admissionOf(owners[0]);
  const first = issuedOn !== null && since !== null && startOfDay(since) > issuedOn ? null : owners[0];

  return {
    certificateNo: r.shareCertificateNo?.trim() || "",
    name: first?.name || "",
    memberNo: first?.register?.memberNo ?? null,
    holder,
    shares: r.shares ?? null,
    face: r.shares && r.shareValue ? Math.round((r.shareValue / r.shares) * 100) / 100 : (authorisedFace ?? null),
    from: r.shareFrom ?? null,
    to: r.shareTo ?? null,
    paid: r.shareValue ?? null,
    issuedOn,
    transfers: owners.flatMap((owner, i) =>
      owner === first ? [] : [{ date: admissionOf(owner), from: owners[i - 1]?.register?.memberNo ?? null, to: owner.register?.memberNo ?? null, name: owner.name }],
    ),
  };
}

/** What the register lacks: a line to fill in on the certificate. */
export function missingIn(c: ShareCertificate): string[] {
  return [
    !c.certificateNo && "the certificate number",
    c.name && !c.memberNo && "the member's number",
    !c.shares && "the number of shares",
    (c.from === null || c.to === null) && "the numbers of the shares",
    c.paid === null && "the amount paid",
    c.issuedOn === null && "the date of issue",
  ].filter((x): x is string => !!x);
}
