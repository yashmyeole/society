"use client";

import { Icon, type IconName } from "@/components/Icon";
import { SEND_LABELS, type SendVia, sendTargets } from "@/lib/send";

const ICONS: Record<SendVia, IconName> = { whatsapp: "message", sms: "phone", email: "mail", letter: "file" };

/**
 * WhatsApp, SMS and e-mail buttons for one message to one member. Each opens
 * the app with the message filled in; the treasurer presses send there.
 */
export function SendButtons({
  text,
  subject,
  phone,
  email,
  onSend,
  className = "btn btn-ghost btn-sm",
  compact = false,
  action = "Send",
}: {
  text: string;
  subject: string;
  phone?: string;
  email?: string;
  /** Called when a button is used (the message was opened, not necessarily sent). */
  onSend?: (via: SendVia) => void;
  className?: string;
  /** Icons only (for tables); the name is in the tooltip. */
  compact?: boolean;
  /** "Send" or "Remind", for the tooltip and screen readers. */
  action?: string;
}) {
  const cls = compact ? `${className} btn-icon` : className;
  return (
    <>
      {sendTargets({ text, subject, phone, email }).map((t) =>
        t.href ? (
          <a
            key={t.via}
            className={cls}
            href={t.href}
            title={`${action} by ${SEND_LABELS[t.via]}`}
            aria-label={compact ? `${action} by ${SEND_LABELS[t.via]}` : undefined}
            // wa.me is a web page; sms: and mailto: hand over to an app.
            {...(t.via === "whatsapp" ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            onClick={() => onSend?.(t.via)}
          >
            <Icon name={ICONS[t.via]} />
            {!compact && ` ${SEND_LABELS[t.via]}`}
          </a>
        ) : (
          <span
            key={t.via}
            className={`${cls} cursor-not-allowed opacity-40`}
            aria-disabled="true"
            aria-label={compact ? `${action} by ${SEND_LABELS[t.via]}: ${t.missing}` : undefined}
            title={`${t.missing}. Add it in Members.`}
          >
            <Icon name={ICONS[t.via]} />
            {!compact && ` ${SEND_LABELS[t.via]}`}
          </span>
        ),
      )}
    </>
  );
}
