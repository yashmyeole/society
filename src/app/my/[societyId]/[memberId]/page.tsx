"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { get, ref } from "firebase/database";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { emailKey } from "@/lib/access";
import { isPermissionError } from "@/lib/audit";
import { type PortalFlat, portalFlats } from "@/lib/memberPortal";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AppShell } from "@/components/AppShell";
import { StatementCopyView } from "@/components/PublicStatementView";
import { VerifyEmailPrompt } from "@/components/MemberPortal";
import { EmptyState, PageLoader } from "@/components/ui";

/** A member's own statement, as the society published it for their e-mail. */
export default function MyStatementPage() {
  const params = useParams();
  const societyId = String(params.societyId || "");
  const memberId = String(params.memberId || "");
  const { user } = useAuth();
  const key = user?.email && user.emailVerified ? emailKey(user.email) : "";
  const path = key && societyId && memberId ? `memberPortal/${key}/${societyId}/${memberId}` : "";
  const [loaded, setLoaded] = useState<{ path: string; flat: PortalFlat | null }>({ path: "", flat: null });
  const [yearId, setYearId] = useState("");

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    get(ref(db, path))
      .then((snap) => {
        const flat = snap.exists() ? portalFlats({ [societyId]: { [memberId]: snap.val() } })[0] || null : null;
        if (!cancelled) setLoaded({ path, flat });
      })
      .catch((error) => {
        if (!isPermissionError(error)) console.error("Error loading statement:", error);
        if (!cancelled) setLoaded({ path, flat: null });
      });
    return () => {
      cancelled = true;
    };
  }, [path, societyId, memberId]);

  const flat = loaded.path === path ? loaded.flat : null;
  const current = flat?.years.find((y) => y.yearId === yearId) || flat?.years[0] || null;

  return (
    <ProtectedRoute>
      <AppShell crumbs={[{ label: "Home", href: "/home" }, { label: current?.location || current?.memberName || "Statement" }]}>
        <div className="page">
          {user && !key ? (
            <VerifyEmailPrompt prominent />
          ) : loaded.path !== path ? (
            <PageLoader label="Loading your statement…" />
          ) : !flat || !current ? (
            <div className="card">
              <EmptyState
                icon="file"
                title="Nothing to show"
                description="This statement isn't published for your e-mail. Ask your society office to publish it in the member portal."
                action={
                  <Link href="/home" className="btn btn-secondary">
                    Back to home
                  </Link>
                }
              />
            </div>
          ) : (
            <div className="mx-auto max-w-3xl">
              {flat.years.length > 1 && (
                <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Financial year">
                  {flat.years.map((y) => (
                    <button
                      key={y.yearId}
                      type="button"
                      role="tab"
                      aria-selected={y.yearId === current.yearId}
                      className={`btn btn-sm ${y.yearId === current.yearId ? "btn-primary" : "btn-secondary"}`}
                      onClick={() => setYearId(y.yearId)}
                    >
                      FY {y.yearLabel}
                    </button>
                  ))}
                </div>
              )}
              <StatementCopyView key={current.yearId} s={current} />
            </div>
          )}
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
