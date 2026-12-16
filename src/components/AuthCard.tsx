import type { ReactNode } from "react";
import Link from "next/link";
import { Logo } from "@/components/AppShell";

/** Centered card used by the sign-in and sign-up pages. */
export function AuthCard({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] px-4 py-10">
      <Link href="/" className="mb-8 rounded-lg" aria-label="Home page">
        <Logo />
      </Link>
      <div className="card w-full max-w-sm p-6 sm:p-8">
        <h1 className="text-xl font-bold text-slate-900">{title}</h1>
        <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
        <div className="mt-6">{children}</div>
      </div>
      <p className="mt-6 text-sm text-slate-600">{footer}</p>
    </div>
  );
}
