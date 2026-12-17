"use client";

import Link from "next/link";
import { AuthCard } from "@/components/AuthCard";

/**
 * There is no sign-up: accounts are made by invitation (src/lib/invitations.ts).
 * Old links to /signup land here.
 */
export default function SignupPage() {
  return (
    <AuthCard
      title="Accounts are by invitation"
      subtitle="Nobody can make an account here on their own."
      footer={
        <>
          Already invited?{" "}
          <Link href="/login" className="link">
            Sign in
          </Link>
        </>
      }
    >
      <div className="space-y-3 text-sm text-slate-700">
        <p>
          Your society&apos;s admin invites you with your e-mail. You get an e-mail with a link to set your password;
          then you sign in with that e-mail and password.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Chairman, Secretary and Treasurer keep the society&apos;s books.</li>
          <li>Committee members can see the books.</li>
          <li>Members see their own flat&apos;s account: bills, payments and what is due.</li>
        </ul>
        <p>No e-mail yet? Ask your society office to invite you, and check your spam folder.</p>
        <Link href="/login" className="btn btn-primary w-full">
          Go to sign in
        </Link>
      </div>
    </AuthCard>
  );
}
