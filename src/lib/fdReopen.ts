/**
 * “Open again”: a fixed deposit that was marked as ended or renewed by
 * mistake. The register has it back, and what was entered with “Closed” or
 * “Renew” can be taken out with it: the receipts, the adjustments, the new
 * deposit.
 */
import { type AccountsTransaction, FD_HEADS, type FixedDeposit, type Journal } from "@/lib/accounts";
import { depositName } from "@/lib/fdInterest";
import { FD_INTEREST_HEAD } from "@/lib/transactionHeads";

export interface EnteredWithEnd {
  entries: AccountsTransaction[];
  journals: Journal[];
  /** The deposit that took its place. */
  renewedAs: FixedDeposit | null;
}

/**
 * What of this year was entered when the deposit ended. Deposits closed
 * before that was kept are recognised by the wording and the date.
 */
export function enteredWithEnd(
  fd: FixedDeposit,
  { transactions, journals, fds }: { transactions: AccountsTransaction[]; journals: Record<string, Omit<Journal, "id">> | null | undefined; fds: FixedDeposit[] },
): EnteredWithEnd {
  const all = Object.entries(journals || {}).map(([id, j]) => ({ ...j, id }));
  const kept = fd.closedWith;
  if (kept) {
    return {
      entries: transactions.filter((t) => kept.entries?.includes(t.id)),
      journals: all.filter((j) => kept.journals?.includes(j.id)),
      renewedAs: fds.find((f) => f.id === kept.renewedAs) || null,
    };
  }
  const which = depositName(fd);
  if (!which || !fd.closedOn) return { entries: [], journals: [], renewedAs: null };
  const renewal = `Interest added to the F.D. ${which} on renewal`;
  const made = all.filter(
    (j) =>
      j.date === fd.closedOn &&
      (j.narration === renewal ||
        j.narration === `TDS deducted by the bank on the interest of F.D. ${which}` ||
        j.narration?.startsWith(`Interest of F.D. ${which} added to `)),
  );
  return {
    entries: transactions.filter(
      (t) =>
        t.date === fd.closedOn &&
        t.transactionType === "income" &&
        [FD_HEADS.closed, FD_INTEREST_HEAD].includes(t.incomeType || "") &&
        (t.reason === `F.D. ${which}` || !!t.reason?.startsWith(`Taken back by the bank: F.D. ${which} `)),
    ),
    journals: made,
    renewedAs: made.some((j) => j.narration === renewal)
      ? fds.find((f) => f.id !== fd.id && f.startDate === fd.closedOn && f.bank === fd.bank && f.principal >= fd.principal) || null
      : null,
  };
}

/** What to save. `takeOut`: the entries made with it go too. */
export function reopenUpdates(
  fd: FixedDeposit,
  found: EnteredWithEnd,
  { societyId, yearId, takeOut }: { societyId: string; yearId: string; takeOut: boolean },
): Record<string, unknown> {
  const register = `societies/${societyId}/fds`;
  return {
    [`${register}/${fd.id}/status`]: "active",
    [`${register}/${fd.id}/closedOn`]: null,
    [`${register}/${fd.id}/closedWith`]: null,
    ...(takeOut
      ? {
          ...Object.fromEntries(found.entries.map((t) => [`transactions/${t.id}`, null])),
          ...Object.fromEntries(found.journals.map((j) => [`financialYears/${yearId}/journals/${j.id}`, null])),
          ...(found.renewedAs ? { [`${register}/${found.renewedAs.id}`]: null } : {}),
        }
      : {}),
  };
}
