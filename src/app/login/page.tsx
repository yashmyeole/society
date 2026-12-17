"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { sendPasswordResetEmail, signInWithEmailAndPassword } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { friendlyAuthError } from "@/lib/authErrors";
import { AuthCard } from "@/components/AuthCard";
import { Alert, Field } from "@/components/ui";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();

  // Already signed in: go straight to the societies list
  useEffect(() => {
    if (!authLoading && user) {
      router.push("/home");
    }
  }, [user, authLoading, router]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      await signInWithEmailAndPassword(auth, email, password);
      router.push("/home");
    } catch (err) {
      setError(friendlyAuthError(err, "Couldn't sign in. Please try again."));
    } finally {
      setLoading(false);
    }
  };

  // A link to set a new password. Firebase sends it only if the account
  // exists, and says the same either way (nobody learns who has one).
  const handleForgot = async () => {
    setError("");
    setNotice("");
    const address = email.trim();
    if (!address) {
      setError("Enter your e-mail above first.");
      return;
    }
    try {
      try {
        await sendPasswordResetEmail(auth, address, { url: `${window.location.origin}/login` });
      } catch (err) {
        if (!/continue-uri/.test(String((err as { code?: string })?.code || ""))) throw err;
        await sendPasswordResetEmail(auth, address);
      }
      setNotice(`If ${address} has an account, a link to set a new password is on its way. Check the inbox (and spam).`);
    } catch (err) {
      setError(friendlyAuthError(err, "Couldn't send the link. Please try again."));
    }
  };

  return (
    <AuthCard
      title="Sign in"
      subtitle="Sign in with the e-mail your society invited."
      footer={
        <>
          New here? Accounts are by invitation: your society&apos;s admin e-mails you a link to set your password.{" "}
          <Link href="/signup" className="link">
            More
          </Link>
        </>
      }
    >
      <form className="space-y-4" onSubmit={handleLogin} noValidate={false}>
        <Field label="Email" htmlFor="email">
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            className="input"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Password" htmlFor="password">
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            className="input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>

        <div className="-mt-2 text-right">
          <button type="button" className="link text-sm" onClick={handleForgot}>
            Forgot password?
          </button>
        </div>

        {error && <Alert tone="danger">{error}</Alert>}
        {notice && <Alert tone="success">{notice}</Alert>}

        <button
          type="submit"
          disabled={loading}
          className="btn btn-primary w-full"
        >
          {loading ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </AuthCard>
  );
}
