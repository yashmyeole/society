"use client";

import { useMemo, useState } from "react";
import { Alert } from "@/components/ui";
import { Icon } from "@/components/Icon";
import { useYearAccess } from "@/context/SocietyAccess";
import { saveChanges, saveErrorMessage } from "@/lib/audit";
import { openingsTyped, openingsUnsure } from "@/lib/carryForward";
import { formatMoney } from "@/lib/format";
import { type DemandHead, type MemberStatement, formatDueBalance, formatMemberLocation, getFinancialYearRange, hasAnyDemand, membersCarriedForward } from "@/lib/memberDues";
import { changedSinceLastYear, duesAsOneAmount, forwardUpdates, keptOut, oneAmountsForward, oneAmountsForwardText } from "@/lib/openingDues";
import { chartFor } from "@/lib/useAccounts";
import type { useYearData } from "@/lib/useYearData";
import { accountsOfYear } from "@/lib/yearBooks";

/**
 * Last year's books were changed after this year began: members whose closing
 * dues there aren't what this year starts with, and a button to bring them
 * forward. Nothing when this year was typed from the audited balance sheet.
 */
export function LastYearDuesNotice({
  societyId,
  yearId,
  data,
  last,
}: {
  societyId: string;
  yearId: string;
  data: ReturnType<typeof useYearData>;
  last: { statements: Map<string, MemberStatement>; demands: DemandHead[] } | null;
}) {
  const { canEdit } = useYearAccess();
  const [now] = useState(() => Date.now());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const { year, previousYear, members, statements } = data;
  const label = previousYear?.year || "";
  const chart = chartFor(data);

  const changed = useMemo(() => {
    const end = getFinancialYearRange(previousYear?.year)?.end;
    if (!year || !previousYear || !last || year.lock || !end || end > now) return [];
    if (!hasAnyDemand(last.demands) || openingsTyped(year) || openingsUnsure(year, previousYear)) return [];
    return changedSinceLastYear(members, year.year, last, statements, duesAsOneAmount(year.openingBalances, chart));
  }, [year, previousYear, last, members, statements, chart, now]);
  if (!changed.length) return null;

  /** Nothing was brought forward yet, rather than changed since. */
  const notYet = Array.from(statements.values()).every((s) => !s.openingDue);
  const nameOf = (c: (typeof changed)[number]) => [formatMemberLocation(c.member), c.member.name].filter(Boolean).join(" ");

  const bringForward = async () => {
    // Last year's dues can be in the balance sheet as one amount: the members' own take its place, unless
    // last year's books closed with such an amount as well.
    const books = last && accountsOfYear(previousYear, data.previousTransactions, last, chartFor(data, "previous"), now);
    const totals = membersCarriedForward(members, year?.year, last?.statements || new Map(), last?.demands);
    // The others keep what they start with, and a part of the one amount entered for them stays out of it.
    const one = duesAsOneAmount(year?.openingBalances, chart);
    const kept = keptOut(statements, totals.dues, changed.map((c) => c.member.id), one);
    const ones = oneAmountsForward(one, (account) => books?.balances.get(account)?.closing || 0, totals, kept);
    const onesText = oneAmountsForwardText(ones, formatMoney);
    const list = changed.slice(0, 10).map((c) => `${nameOf(c)}: ${formatDueBalance(c.closing)}`);
    const ok = window.confirm(
      `Start this year with what these members owed at the end of FY ${label}?\n\n${list.join("\n")}${
        changed.length > list.length ? `\nand ${changed.length - list.length} more` : ""
      }\n\nThis replaces what is entered for them now.${onesText ? ` ${onesText}` : ""}`,
    );
    if (!ok) return;
    setSaving(true);
    setError("");
    try {
      await saveChanges(forwardUpdates(yearId, Object.fromEntries(changed.map((c) => [c.member.id, c.dues])), ones, year?.openingBalances), {
        societyId,
        yearId,
        action: "update",
        entity: "opening",
        summary: `Opening balances of ${changed.length} member${changed.length === 1 ? "" : "s"} brought forward again from FY ${label}${onesText ? `. ${onesText}` : ""}`,
        before: Object.fromEntries(changed.map((c) => [c.member.id, c.opening])),
        after: Object.fromEntries(changed.map((c) => [c.member.id, c.closing])),
      });
      data.reload();
    } catch (e) {
      setError(saveErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="no-print">
      <Alert
        tone="warning"
        title={notYet ? `The dues of FY ${label} aren't brought forward yet` : `FY ${label} closed with other dues than this year starts with`}
        action={
          canEdit ? (
            <button type="button" className="btn btn-secondary btn-sm" onClick={bringForward} disabled={saving}>
              <Icon name="swap" /> {saving ? "Saving…" : "Bring forward from last year"}
            </button>
          ) : undefined
        }
      >
        {changed
          .slice(0, 6)
          .map((c) => `${nameOf(c)}: ${formatDueBalance(c.closing)} last year${notYet ? "" : `, ${formatDueBalance(c.opening)} here`}`)
          .join("; ")}
        {changed.length > 6 ? ` and ${changed.length - 6} more` : ""}. {notYet ? "Until then these members seem to owe less, or more, than they do." : "Last year's entries or charges were changed after this year began."}
        {error && <span className="mt-1 block font-semibold text-red-700">{error}</span>}
      </Alert>
    </div>
  );
}
