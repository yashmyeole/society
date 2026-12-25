/**
 * Sending bills, reminders and receipts one member at a time through the
 * treasurer's own WhatsApp, SMS or e-mail app: the app fills in the message
 * and the treasurer presses send. No messaging provider is involved, so
 * nothing goes out without a person sending it (and no member's number or
 * address leaves the society's records).
 */
import { whatsappLink, whatsappNumber } from "@/lib/society";

/** "letter": printed, for reminders. */
export type SendVia = "whatsapp" | "sms" | "email" | "letter";

export const SEND_LABELS: Record<SendVia, string> = { whatsapp: "WhatsApp", sms: "SMS", email: "E-mail", letter: "letter" };

/** A message opened for one member (financialYears/{id}/billsSent, reminders). */
export interface SentMark {
  at: number;
  via: SendVia;
  byEmail?: string | null;
  /** Amount in the message, to tell when the bill changed after sending. */
  total?: number;
}

export const isEmail = (v?: string) => /^[^\s@,;<>()]+@[^\s@,;<>()]+\.[^\s@,;<>()]{2,}$/.test((v || "").trim());

/** "+91XXXXXXXXXX" for an Indian mobile number, else "". */
export function smsNumber(contact?: string): string {
  const n = whatsappNumber(contact);
  return n ? `+${n}` : "";
}

/** WhatsApp's *bold* markers, which SMS and e-mail would show as they are. */
export const plainText = (text: string) => text.replace(/\*([^*\n]+)\*/g, "$1");

/** Works on Android and iOS ("?&body=" is read by both). */
export function smsLink(text: string, contact?: string): string {
  return `sms:${smsNumber(contact)}?&body=${encodeURIComponent(plainText(text))}`;
}

export function mailtoLink(to: string, subject: string, body: string): string {
  const enc = (v: string) => encodeURIComponent(v.replace(/\r?\n/g, "\r\n"));
  const address = encodeURIComponent(to.trim()).replace(/%40/g, "@");
  return `mailto:${address}?subject=${enc(subject)}&body=${enc(plainText(body))}`;
}

export interface SendTarget {
  via: SendVia;
  href: string | null;
  /** Why it can't be used, when href is null. */
  missing?: string;
}

/** The three ways to send one message to one member. */
export function sendTargets(input: { text: string; subject: string; phone?: string; email?: string }): SendTarget[] {
  return [
    { via: "whatsapp", href: whatsappLink(input.text, input.phone) },
    smsNumber(input.phone)
      ? { via: "sms", href: smsLink(input.text, input.phone) }
      : { via: "sms", href: null, missing: "No mobile number saved" },
    isEmail(input.email)
      ? { via: "email", href: mailtoLink(input.email as string, input.subject, input.text) }
      : { via: "email", href: null, missing: "No e-mail address saved" },
  ];
}

/** "12/11/2026 by WhatsApp" */
export const sentLabel = (mark: SentMark, formatDate: (n: number) => string) =>
  `${formatDate(mark.at)} by ${SEND_LABELS[mark.via] || mark.via}`;
