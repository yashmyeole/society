/**
 * Society details printed on bills and receipts (societies/{id}).
 */
export interface SocietyProfile {
  name: string;
  address: string;
  contactNumber: string;
  registrationNo: string;
  state: string;
  gstin: string;
  /** Income-tax PAN of the society. */
  pan: string;
  /** Tax deduction account number, needed to deduct and pay TDS. */
  tan: string;
  bankName: string;
  bankAccountName: string;
  bankAccountNumber: string;
  ifsc: string;
  upiId: string;
  /** Who signs bills and receipts, e.g. "Hon. Treasurer". */
  signatory: string;
}

export const SOCIETY_PROFILE_FIELDS: Array<keyof SocietyProfile> = [
  "name",
  "address",
  "contactNumber",
  "registrationNo",
  "state",
  "gstin",
  "pan",
  "tan",
  "bankName",
  "bankAccountName",
  "bankAccountNumber",
  "ifsc",
  "upiId",
  "signatory",
];

export const INDIAN_STATES = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh",
  "Goa", "Gujarat", "Haryana", "Himachal Pradesh", "Jharkhand", "Karnataka",
  "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur", "Meghalaya", "Mizoram",
  "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu",
  "Telangana", "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal",
  "Andaman and Nicobar Islands", "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir",
  "Ladakh", "Lakshadweep", "Puducherry",
];

export function normaliseSociety(raw: unknown): SocietyProfile {
  const value = (raw || {}) as Record<string, unknown>;
  const text = (key: string) =>
    typeof value[key] === "string" ? (value[key] as string).trim() : "";
  return {
    name: text("name"),
    address: text("address"),
    contactNumber: text("contactNumber"),
    registrationNo: text("registrationNo"),
    state: text("state"),
    gstin: text("gstin").toUpperCase(),
    pan: text("pan").toUpperCase(),
    tan: text("tan").toUpperCase(),
    bankName: text("bankName"),
    bankAccountName: text("bankAccountName"),
    bankAccountNumber: text("bankAccountNumber"),
    ifsc: text("ifsc").toUpperCase(),
    upiId: text("upiId"),
    signatory: text("signatory"),
  };
}

export const isMaharashtra = (state?: string) =>
  (state || "").trim().toLowerCase() === "maharashtra";

/** Lines telling members how to pay (empty when nothing is set). */
export function paymentDetailLines(s: SocietyProfile): string[] {
  const lines: string[] = [];
  const bank = [
    s.bankAccountName && `A/c name: ${s.bankAccountName}`,
    s.bankAccountNumber && `A/c no: ${s.bankAccountNumber}`,
    s.ifsc && `IFSC: ${s.ifsc}`,
    s.bankName && `Bank: ${s.bankName}`,
  ].filter(Boolean);
  if (bank.length) lines.push(bank.join(" · "));
  if (s.upiId) lines.push(`UPI: ${s.upiId}`);
  return lines;
}

/**
 * UPI payment link (NPCI "upi://pay"), opened by any UPI app or scanned as a
 * QR code. The amount is fixed when given; the note shows in the payer's app.
 */
export function upiLink({
  upiId,
  payee,
  amount,
  note,
}: {
  upiId: string;
  payee: string;
  amount?: number;
  note?: string;
}): string {
  const enc = (v: string) => encodeURIComponent(v).replace(/%40/g, "@");
  const parts = [`pa=${enc(upiId.trim())}`, `pn=${enc(payee.trim().slice(0, 50))}`];
  if (amount && amount > 0) parts.push(`am=${(Math.round(amount * 100) / 100).toFixed(2)}`);
  parts.push("cu=INR");
  if (note) parts.push(`tn=${enc(note.trim().slice(0, 50))}`);
  return `upi://pay?${parts.join("&")}`;
}

/** A UPI ID looks like name@bank. */
export const isUpiId = (v?: string) => /^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/.test((v || "").trim());

export const hasPaymentDetails = (s: SocietyProfile) =>
  !!(s.bankAccountNumber || s.upiId);

/** Indian mobile number in a form wa.me accepts ("91XXXXXXXXXX"), or "". */
export function whatsappNumber(contact?: string): string {
  const digits = (contact || "").replace(/\D/g, "");
  if (/^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  if (/^91[6-9]\d{9}$/.test(digits)) return digits;
  if (/^0[6-9]\d{9}$/.test(digits)) return `91${digits.slice(1)}`;
  return "";
}

export function whatsappLink(text: string, contact?: string): string {
  const number = whatsappNumber(contact);
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}
