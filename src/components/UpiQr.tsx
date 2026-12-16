"use client";

import { useMemo } from "react";
import { encodeQr, qrPath } from "@/lib/qr";
import { formatMoney } from "@/lib/format";
import { isUpiId, upiLink } from "@/lib/society";

/**
 * "Scan to pay" QR code for the society's UPI ID. Renders nothing when the
 * UPI ID is missing or malformed.
 */
export function UpiQr({
  upiId,
  payee,
  amount,
  note,
  size = 112,
  caption = true,
}: {
  upiId?: string;
  payee: string;
  amount?: number;
  note?: string;
  size?: number;
  caption?: boolean;
}) {
  const link = isUpiId(upiId) ? upiLink({ upiId: upiId as string, payee, amount, note }) : "";
  const qr = useMemo(() => (link ? encodeQr(link, "M") : null), [link]);
  if (!qr) return null;
  const border = 2;
  const dim = qr.size + border * 2;
  return (
    <figure className="inline-flex flex-col items-center gap-1 text-center">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${dim} ${dim}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label={`UPI QR code to pay ${payee}${amount ? ` ${formatMoney(amount)}` : ""}`}
      >
        <rect width={dim} height={dim} fill="#fff" />
        <path d={qrPath(qr, border)} fill="#000" />
      </svg>
      {caption && (
        <figcaption className="text-[11px] leading-tight text-slate-600">
          Scan with any UPI app
          {amount && amount > 0 ? (
            <>
              <br />
              to pay <span className="font-semibold text-slate-900">{formatMoney(amount)}</span>
            </>
          ) : null}
        </figcaption>
      )}
    </figure>
  );
}
