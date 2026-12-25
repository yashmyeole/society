/**
 * A member's statement shared by link (publicStatements/{token}).
 *
 * The link holds a copy of one member's statement made when it was shared
 * or last updated – never the society's other data – so it can be opened
 * without signing in. Stopping sharing deletes the copy.
 */
import { type MemberStatement, getFinancialYearRange } from "@/lib/memberDues";

export interface PublicStatementRow {
  /** Date (ms), null when unknown. */
  d: number | null;
  /** Particulars. */
  p: string;
  /** Receipt no. */
  r?: string;
  dr: number;
  cr: number;
  /** Balance after the row (+ due, − advance). */
  b: number;
  /** Dues written off, not paid. */
  w?: boolean;
  /** Upcoming demand (dated after the day it was shared). */
  u?: boolean;
  /** The balance is only for months still to come: the last month that is paid (its first day). */
  to?: number;
}

export interface PublicStatement {
  v: 1;
  societyId: string;
  yearId: string;
  memberId: string;
  societyName: string;
  societyAddress: string;
  registrationNo: string;
  memberName: string;
  location: string;
  yearLabel: string;
  openingDue: number;
  rows: PublicStatementRow[];
  closingDue: number;
  /** Due counting only entries up to the day it was made. */
  dueNow: number;
  upiId: string;
  payee: string;
  paymentLines: string[];
  updatedAt: number;
  updatedBy: string;
}

/** financialYears/{id}/statementLinks/{memberId} */
export interface StatementLink {
  token: string;
  createdAt: number;
  updatedAt: number;
}

/** 144 random bits, URL-safe (24 characters). */
export function newStatementToken(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const isStatementToken = (t: string) => /^[A-Za-z0-9_-]{20,64}$/.test(t);

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function buildPublicStatement(input: {
  societyId: string;
  yearId: string;
  yearLabel: string;
  society: {
    name: string;
    address: string;
    registrationNo: string;
    upiId: string;
    bankAccountName: string;
  };
  paymentLines: string[];
  statement: MemberStatement;
  location: string;
  by: string;
  now: number;
}): PublicStatement {
  const { statement: st } = input;
  return {
    v: 1,
    societyId: input.societyId,
    yearId: input.yearId,
    memberId: st.member.id,
    societyName: input.society.name,
    societyAddress: input.society.address,
    registrationNo: input.society.registrationNo,
    memberName: st.member.name,
    location: input.location,
    yearLabel: input.yearLabel,
    openingDue: r2(st.openingDue),
    rows: st.rows.map((row) => {
      const out: PublicStatementRow = { d: row.date, p: row.particulars, dr: r2(row.debit), cr: r2(row.credit), b: r2(row.balance) };
      if (row.receiptNumber) out.r = row.receiptNumber;
      if (row.kind === "write-off") out.w = true;
      if (row.upcoming) out.u = true;
      if (row.paidUpTo !== undefined) out.to = row.paidUpTo;
      return out;
    }),
    closingDue: r2(st.closingDue),
    dueNow: r2(st.dueAsOfToday),
    upiId: input.society.upiId,
    payee: input.society.bankAccountName || input.society.name,
    paymentLines: input.paymentLines,
    updatedAt: input.now,
    updatedBy: input.by,
  };
}

/**
 * The last day of the statement's year once it is over, else null. What was
 * paid after it is in the next year's statement, so nothing is asked for here.
 */
export function finishedOn(yearLabel: string, now: number): number | null {
  const range = getFinancialYearRange(yearLabel);
  if (!range || now < range.end) return null;
  const end = new Date(range.end);
  return new Date(end.getFullYear(), end.getMonth(), 0).getTime();
}

export const statementUrl = (origin: string, token: string) => `${origin}/m/${token}`;
