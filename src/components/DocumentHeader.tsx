import type { ReactNode } from "react";
import type { SocietyProfile } from "@/lib/society";

/** Letterhead of a printed bill, receipt or report. */
export function DocumentHeader({
  society,
  title,
  subtitle,
}: {
  society: SocietyProfile;
  title: ReactNode;
  subtitle?: ReactNode;
}) {
  const reg = [
    society.registrationNo && `Regd. No. ${society.registrationNo}`,
    society.gstin && `GSTIN ${society.gstin}`,
  ].filter(Boolean);
  return (
    <div className="flex flex-col gap-3 border-b-2 border-slate-800 pb-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <p className="text-lg font-bold uppercase leading-tight tracking-wide text-slate-900">
          {society.name || "Society"}
        </p>
        {reg.length > 0 && <p className="text-xs text-slate-600">{reg.join(" · ")}</p>}
        {society.address && (
          <p className="mt-0.5 whitespace-pre-line text-xs text-slate-600">{society.address}</p>
        )}
      </div>
      <div className="shrink-0 sm:text-right">
        <p className="text-base font-bold uppercase tracking-wider text-slate-900">{title}</p>
        {subtitle && <p className="text-xs text-slate-600">{subtitle}</p>}
      </div>
    </div>
  );
}

/** "For <society>" signature block. */
export function SignatureBlock({ society }: { society: SocietyProfile }) {
  return (
    <div className="mt-6 text-right text-sm">
      <p className="text-slate-700">
        For <span className="uppercase">{society.name || "the society"}</span>
      </p>
      <div className="h-10" />
      <p className="font-semibold text-slate-900">{society.signatory || "Authorised signatory"}</p>
    </div>
  );
}
