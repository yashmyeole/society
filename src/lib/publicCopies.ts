/**
 * What people outside the books can see – statement links and the member
 * portal – goes when what it was copied from is deleted. The changes are
 * saved in the same update as the deletion.
 */
import { get, ref } from "firebase/database";
import { db } from "@/lib/firebase";
import { readWhere } from "@/lib/access";
import type { StatementLink } from "@/lib/publicStatement";
import { type CopiesScope, type PortalEntry, emailChangeUpdates, publicCopiesUpdates } from "@/lib/memberPortal";

/** Saving a member with another e-mail: the changes that take down what the old one could see. */
export async function removeCopiesForOldEmail(
  societyId: string,
  memberId: string,
  newSavedEmail: string,
): Promise<Record<string, null>> {
  const snap = await get(ref(db, `societies/${societyId}/portal/${memberId}`));
  return emailChangeUpdates(societyId, memberId, snap.val() as PortalEntry | null, newSavedEmail);
}

/** Reads the links and the portal note, and returns the changes to save with the deletion. */
export async function removePublicCopies(scope: CopiesScope): Promise<Record<string, null>> {
  const links: Record<string, Record<string, StatementLink> | null> = {};
  const [portal] = await Promise.all([
    get(ref(db, `societies/${scope.societyId}/portal`)).then((snap) => snap.val() as Record<string, PortalEntry> | null),
    scope.kind === "year"
      ? get(ref(db, `financialYears/${scope.yearId}/statementLinks`)).then((snap) => {
          links[scope.yearId] = snap.val();
        })
      : // The society's years: through readWhere, which still works where the
        // published rules don't have the societyId index yet.
        readWhere("financialYears", "societyId", scope.societyId).then((found) => {
          Object.entries(found as Record<string, { statementLinks?: Record<string, StatementLink> }>).forEach(
            ([yearId, year]) => {
              links[yearId] = year?.statementLinks || null;
            },
          );
        }),
  ]);
  return publicCopiesUpdates(scope, portal, links);
}
