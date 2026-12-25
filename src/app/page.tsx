"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/context/AuthContext";
import { Logo, APP_NAME } from "@/components/AppShell";
import { Icon, type IconName } from "@/components/Icon";
import { PageLoader } from "@/components/ui";

const FEATURES: Array<{ icon: IconName; title: string; text: string }> = [
  {
    icon: "transactions",
    title: "Income and expenses",
    text: "Record every receipt and payment with date, head, mode (cash, cheque, UPI) and receipt number.",
  },
  {
    icon: "book",
    title: "Cashbook",
    text: "Bank and cash book with running balances, month by month. Download as Excel or PDF.",
  },
  {
    icon: "receipt",
    title: "Charges and bills",
    text: "Maintenance, sinking fund, parking or one-time charges – the same for all flats or different per flat.",
  },
  {
    icon: "ledger",
    title: "Member dues",
    text: "See what each member was charged and what they paid, with arrears and advances carried forward.",
  },
  {
    icon: "swap",
    title: "Flat sales",
    text: "When a flat changes hands, the old owner is charged up to the sale and the new owner after it.",
  },
  {
    icon: "download",
    title: "Ready for the auditor",
    text: "Member-wise and flat-wise ledgers and summaries exported to Excel in one click.",
  },
];

const STEPS = [
  {
    title: "Add your society",
    text: "Name, address and a financial year (April–March).",
  },
  {
    title: "Add members and charges",
    text: "Each flat, its owner and what it is charged.",
  },
  {
    title: "Record entries",
    text: "Cashbook, dues and reports update by themselves.",
  },
];

export default function RootPage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) {
      router.push("/home");
    }
  }, [user, loading, router]);

  if (loading || user) {
    return <PageLoader />;
  }

  return (
    <div className="min-h-screen bg-white">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link href="/" aria-label={APP_NAME}>
            <span className="hidden sm:block">
              <Logo />
            </span>
            <span className="sm:hidden">
              <Logo withName={false} />
            </span>
          </Link>
          <nav className="flex items-center gap-2">
            <Link href="/login" className="btn btn-ghost">
              Sign in
            </Link>
            <Link href="/signup" className="btn btn-primary">
              How to join
            </Link>
          </nav>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="bg-[var(--bg)]">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-2">
            <div>
              <p className="badge badge-blue mb-4">For housing society treasurers and secretaries</p>
              <h1 className="text-3xl font-bold leading-tight tracking-tight text-slate-900 sm:text-5xl">
                Your society&apos;s accounts, made simple.
              </h1>
              <p className="mt-4 max-w-xl text-base text-slate-600 sm:text-lg">
                Record income and expenses, keep the cashbook, and know exactly
                which member owes what – without spreadsheets.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link href="/login" className="btn btn-primary btn-lg">
                  Sign in <Icon name="arrowRight" />
                </Link>
                <Link href="/signup" className="btn btn-secondary btn-lg">
                  How to join
                </Link>
              </div>
            </div>

            {/* Simple product preview */}
            <div className="card p-5 sm:p-6" aria-hidden="true">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs font-medium text-slate-500">Green Park Society</p>
                  <p className="text-lg font-bold text-slate-900">FY 2025-2026</p>
                </div>
                <span className="badge badge-green">Up to date</span>
              </div>
              <div className="mt-5 grid grid-cols-2 gap-3">
                {[
                  { label: "Income", value: "₹4,82,500", cls: "text-in" },
                  { label: "Expenses", value: "₹3,16,240", cls: "text-out" },
                  { label: "Bank balance", value: "₹2,41,860", cls: "text-blue-600" },
                  { label: "Dues to collect", value: "₹18,400", cls: "text-out" },
                ].map((k) => (
                  <div key={k.label} className="card-muted p-3">
                    <p className="text-xs text-slate-500">{k.label}</p>
                    <p className={`tabular mt-0.5 text-lg font-bold ${k.cls}`}>{k.value}</p>
                  </div>
                ))}
              </div>
              <div className="mt-5 space-y-2">
                {[
                  { who: "A-101 · Maintenance", amt: "+₹2,400", inc: true },
                  { who: "Lift AMC", amt: "−₹6,500", inc: false },
                  { who: "B-204 · Sinking fund", amt: "+₹1,200", inc: true },
                ].map((r) => (
                  <div key={r.who} className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-sm">
                    <span className="flex items-center gap-2 text-slate-700">
                      <Icon
                        name={r.inc ? "arrowDownIn" : "arrowUpOut"}
                        className={`h-4 w-4 ${r.inc ? "text-in" : "text-out"}`}
                      />
                      {r.who}
                    </span>
                    <span className={`tabular font-semibold ${r.inc ? "text-in" : "text-out"}`}>{r.amt}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Everything a society needs to keep its books
          </h2>
          <p className="mt-2 max-w-2xl text-slate-600">
            Built around how Indian housing societies actually work.
          </p>
          <div className="mt-10 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title}>
                <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                  <Icon name={f.icon} className="h-5 w-5" />
                </span>
                <h3 className="mt-4 font-semibold text-slate-900">{f.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-600">{f.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* How it works */}
        <section className="border-y border-slate-200 bg-[var(--bg)]">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Up and running in three steps
            </h2>
            <ol className="mt-10 grid gap-4 md:grid-cols-3">
              {STEPS.map((s, i) => (
                <li key={s.title} className="card p-5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-600 text-sm font-bold text-white">
                    {i + 1}
                  </span>
                  <h3 className="mt-4 font-semibold text-slate-900">{s.title}</h3>
                  <p className="mt-1 text-sm text-slate-600">{s.text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Final call to action */}
        <section className="mx-auto max-w-6xl px-4 py-14 text-center sm:px-6 sm:py-20">
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Already invited by your society?
          </h2>
          <p className="mx-auto mt-2 max-w-xl text-slate-600">
            Accounts are by invitation: your society&apos;s admin e-mails you a link to set your password.
          </p>
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <Link href="/login" className="btn btn-primary btn-lg">
              Sign in
            </Link>
            <Link href="/signup" className="btn btn-secondary btn-lg">
              How to join
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 py-6 text-sm text-slate-500 sm:flex-row sm:px-6">
          <span>© {new Date().getFullYear()} {APP_NAME}</span>
          <span className="flex gap-4">
            <Link href="/login" className="hover:text-slate-900">Sign in</Link>
            <Link href="/signup" className="hover:text-slate-900">How to join</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
