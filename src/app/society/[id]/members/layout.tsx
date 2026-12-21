"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AppShell } from "@/components/AppShell";
import { Icon } from "@/components/Icon";
import { Alert } from "@/components/ui";
import { ROLE_LABELS } from "@/lib/access";
import { YearAccessProvider, useSocietyAccess } from "@/context/SocietyAccess";

/**
 * Members belong to the society, not to a financial year: one list, the
 * same whichever year you work in. Opened from the society's page.
 */
export default function SocietyMembersLayout({ children }: { children: ReactNode }) {
  const params = useParams();
  const societyId = params.id as string;
  const access = useSocietyAccess(societyId);
  const societyName = (access.society?.name as string | undefined) || "";
  const ready = !access.loading;

  return (
    <ProtectedRoute>
      <AppShell
        crumbs={[
          { label: "Societies", href: "/home" },
          { label: societyName || "Society", href: `/society/${societyId}` },
          { label: "Members" },
        ]}
      >
        <YearAccessProvider
          value={{
            ready,
            ownerId: access.ownerId,
            role: access.role,
            canEdit: ready && access.canEdit,
            canEditSociety: ready && access.canEdit,
            canManage: ready && access.canManage,
            lock: null,
            societyName,
            yearLabel: "",
            reload: access.reload,
          }}
        >
          <div className="no-print mx-auto max-w-6xl px-4 pt-4 sm:px-6">
            <Link href={`/society/${societyId}`} className="link inline-flex items-center gap-1 text-sm">
              <Icon name="arrowLeft" className="h-4 w-4" /> Back to {societyName || "the society"}
            </Link>
          </div>
          {ready && access.role === "viewer" && (
            <div className="no-print mx-auto max-w-6xl px-4 pt-4 sm:px-6">
              <Alert tone="info" title={`${ROLE_LABELS.viewer} access`}>
                You can see the members, but not change them.
              </Alert>
            </div>
          )}
          {ready && !access.role ? (
            <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
              <Alert tone="warning" title="No access">
                {access.error || "This society hasn't been shared with you. Ask its admin to invite your e-mail."}
              </Alert>
            </div>
          ) : (
            children
          )}
        </YearAccessProvider>
      </AppShell>
    </ProtectedRoute>
  );
}
