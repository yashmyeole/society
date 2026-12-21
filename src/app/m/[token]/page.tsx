"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { get, ref } from "firebase/database";
import { db } from "@/lib/firebase";
import { type PublicStatement, isStatementToken } from "@/lib/publicStatement";
import { PublicStatementView } from "@/components/PublicStatementView";

/** A member's statement, opened from a link without signing in. */
export default function MemberStatementPage() {
  const params = useParams();
  const token = String(params.token || "");
  const valid = isStatementToken(token);
  // failed: the database didn't answer or refused (until the society's
  // database rules are published, it refuses anyone not signed in).
  const [state, setState] = useState<{ loading: boolean; data: PublicStatement | null; failed?: boolean }>({
    loading: valid,
    data: null,
  });

  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    get(ref(db, `publicStatements/${token}`))
      .then((snap) => {
        if (!cancelled) setState({ loading: false, data: snap.exists() ? (snap.val() as PublicStatement) : null });
      })
      .catch((error) => {
        console.error("Error loading statement:", error);
        if (!cancelled) setState({ loading: false, data: null, failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [token, valid]);

  if (state.loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-sm text-slate-500">
        Loading statement…
      </main>
    );
  }

  const s = state.data;
  if (!s && state.failed) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="card max-w-sm p-6 text-center">
          <h1 className="text-lg font-semibold text-slate-900">The statement can&apos;t be opened right now</h1>
          <p className="mt-2 text-sm text-slate-600">
            Please try again later. If it keeps happening, tell the society office: the link itself is fine.
          </p>
        </div>
      </main>
    );
  }
  if (!s) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="card max-w-sm p-6 text-center">
          <h1 className="text-lg font-semibold text-slate-900">This link doesn&apos;t work</h1>
          <p className="mt-2 text-sm text-slate-600">
            It may have been stopped or replaced. Ask the society office for a new link.
          </p>
        </div>
      </main>
    );
  }

  return <PublicStatementView s={s} />;
}
