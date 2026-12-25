"use client";

import { useState, type ReactNode } from "react";
import { Alert } from "@/components/ui";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { TYPED_OPENINGS } from "@/lib/carryForward";
import type { YearData } from "@/lib/useYearData";

/**
 * This year starts with other figures than the older year closes with, and
 * which of the two is right depends on something only the treasurer knows
 * (openingsUnsure). The answer changes no figure.
 */
export function OpeningsQuestion({
  societyId,
  year,
  previousYear,
  children,
  onSaved,
}: {
  societyId: string;
  year: YearData;
  previousYear: YearData;
  /** What differs. */
  children?: ReactNode;
  onSaved: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const typed = "Typed from the printed balance sheet";
  const brought = `Brought forward from FY ${previousYear.year}`;

  const answer = async (from: string, words: string) => {
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`financialYears/${year.id}/openingFrom`]: from },
        {
          societyId,
          yearId: year.id,
          action: "update",
          entity: "opening",
          entityId: year.id,
          summary: `Opening figures of FY ${year.year}: ${words.charAt(0).toLowerCase()}${words.slice(1)}`,
          before: year.openingFrom || null,
          after: from,
        },
      );
      onSaved();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Alert tone="warning" title={`FY ${previousYear.year} closes with other figures than this year starts with`}>
      {children}
      <p className="mt-1 font-medium">
        Were this year&apos;s opening figures typed from the printed balance sheet, or brought forward from FY {previousYear.year}?
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" className="btn btn-secondary btn-sm whitespace-normal text-left" disabled={busy} onClick={() => answer(TYPED_OPENINGS, typed)}>
          {typed}
        </button>
        <button type="button" className="btn btn-secondary btn-sm whitespace-normal text-left" disabled={busy} onClick={() => answer(previousYear.id, brought)}>
          {brought}
        </button>
      </div>
      {error && <p className="mt-2 text-red-700">{error}</p>}
    </Alert>
  );
}
