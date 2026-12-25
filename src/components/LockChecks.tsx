"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Alert } from "@/components/ui";
import { ratesOf } from "@/lib/assets";
import { chartFor, useAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";
import { reportsOfYear } from "@/lib/yearChecks";

/**
 * What is still open in a year that is about to be locked. It doesn't stop
 * anyone: the auditor may have signed the accounts as they are.
 */
export function LockChecks({ societyId, yearId, onLeave }: { societyId: string; yearId: string; onLeave: () => void }) {
  const data = useYearData(societyId, yearId, { bank: "earlier" });
  const accounts = useAccounts(data);
  const [now] = useState(() => Date.now());
  const checks = useMemo(() => {
    if (data.loading || !data.year) return null;
    const chart = chartFor(data);
    return reportsOfYear(data, chart, accounts, ratesOf(chart, data.year, data.previousYear), now).checks;
  }, [data, accounts, now]);

  if (data.error) return null;
  if (!checks) return <p className="text-sm text-slate-500">Looking through the year&apos;s accounts…</p>;
  const open = checks.filter((c) => c.tone === "warning");
  const look = checks.filter((c) => c.tone === "info").length;
  const all = (
    <Link href={`/society/${societyId}/year/${yearId}/statements`} className="link" onClick={onLeave}>
      See all checks
    </Link>
  );
  if (!open.length) {
    return (
      <Alert tone="success" title="Nothing is left to put right">
        {look ? `${look} ${look === 1 ? "point" : "points"} to look at. ` : ""}
        {all}
      </Alert>
    );
  }
  return (
    <Alert tone="warning" title={`${open.length} ${open.length === 1 ? "point is" : "points are"} still open`}>
      <ul className="mb-1 list-disc space-y-0.5 pl-5">
        {open.slice(0, 6).map((c) => (
          <li key={c.id}>{c.title}</li>
        ))}
      </ul>
      {open.length > 6 && <p className="mb-1">and {open.length - 6} more.</p>}
      <p>
        {all}. Put them right first: after locking, nobody can. If the auditor signed the accounts as they are, lock the year.
      </p>
    </Alert>
  );
}
