"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signOut } from "firebase/auth";
import { auth } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { Icon } from "@/components/Icon";
import { MyFlatsMenuItems } from "@/components/MemberPortal";

export interface Crumb {
  label: string;
  href?: string;
}

export const APP_NAME = "Housing Society Manager";

export function Logo({ withName = true }: { withName?: boolean }) {
  return (
    <span className="flex items-center gap-2">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
        <Icon name="building" className="h-[18px] w-[18px]" />
      </span>
      {withName && (
        <span className="text-[0.9375rem] font-bold tracking-tight text-slate-900">
          {APP_NAME}
        </span>
      )}
    </span>
  );
}

function Breadcrumbs({ crumbs }: { crumbs: Crumb[] }) {
  const last = crumbs[crumbs.length - 1];
  const parent = [...crumbs.slice(0, -1)].reverse().find((c) => c.href);
  return (
    <>
      {/* Phones: back to the parent + where you are */}
      <div className="flex min-w-0 items-center gap-1 md:hidden">
        {parent?.href && (
          <Link
            href={parent.href}
            className="btn btn-ghost btn-icon btn-sm -ml-1"
            aria-label={`Back to ${parent.label}`}
          >
            <Icon name="chevronLeft" className="h-5 w-5" />
          </Link>
        )}
        <span className="truncate text-sm font-semibold text-slate-900">
          {last?.label}
        </span>
      </div>

      {/* Larger screens: full trail */}
      <nav aria-label="Breadcrumb" className="hidden min-w-0 md:block">
        <ol className="flex min-w-0 items-center gap-1 text-sm">
          {crumbs.map((c, i) => {
            const isLast = i === crumbs.length - 1;
            return (
              <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-1">
                {i > 0 && (
                  <Icon name="chevronRight" className="h-4 w-4 text-slate-400" />
                )}
                {c.href && !isLast ? (
                  <Link
                    href={c.href}
                    className="truncate rounded px-1 font-medium text-slate-500 hover:text-slate-900"
                  >
                    {c.label}
                  </Link>
                ) : (
                  <span
                    className="truncate px-1 font-semibold text-slate-900"
                    aria-current={isLast ? "page" : undefined}
                  >
                    {c.label}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
    </>
  );
}

function AccountMenu() {
  const { user } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const email = user?.email || "";
  const initial = (email[0] || "?").toUpperCase();

  const handleSignOut = async () => {
    setOpen(false);
    try {
      await signOut(auth);
    } finally {
      router.push("/login");
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 rounded-full py-1 pl-1 pr-2 hover:bg-slate-100"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Account menu"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-800 text-sm font-bold text-white">
          {initial}
        </span>
        <Icon name="chevronDown" className="hidden h-4 w-4 text-slate-500 sm:block" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-64 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg"
        >
          <div className="border-b border-slate-100 px-4 py-3">
            <p className="text-xs text-slate-500">Signed in as</p>
            <p className="truncate text-sm font-semibold text-slate-900">
              {email}
            </p>
          </div>
          <div className="p-1.5">
            <Link
              href="/home"
              role="menuitem"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              <Icon name="home" className="h-4 w-4 text-slate-500" />
              Home
            </Link>
            <MyFlatsMenuItems onPick={() => setOpen(false)} />
            <button
              type="button"
              role="menuitem"
              onClick={handleSignOut}
              className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium text-red-600 hover:bg-red-50"
            >
              <Icon name="logout" className="h-4 w-4" />
              Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Frame of every signed-in page: top bar (logo, where you are, account),
 * an optional second row (e.g. the financial-year tabs) and the page.
 */
export function AppShell({
  crumbs = [],
  subheader,
  children,
}: {
  crumbs?: Crumb[];
  subheader?: ReactNode;
  children: ReactNode;
}) {
  // Scrolling with the pointer over a number box would change the number that
  // was typed: leave the box, so that the page scrolls instead.
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const box = document.activeElement;
      if (box instanceof HTMLInputElement && box.type === "number" && box === e.target) box.blur();
    };
    document.addEventListener("wheel", onWheel, { capture: true, passive: true });
    return () => document.removeEventListener("wheel", onWheel, { capture: true });
  }, []);

  return (
    <div className="app-shell">
      <header className="app-header no-print sticky top-0 z-30">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <Link
            href="/home"
            className="shrink-0 rounded-lg"
            aria-label={`${APP_NAME} – your societies`}
          >
            <span className="hidden lg:block">
              <Logo />
            </span>
            <span className="lg:hidden">
              <Logo withName={false} />
            </span>
          </Link>
          {crumbs.length > 0 && (
            <>
              <span className="hidden h-6 w-px bg-slate-200 lg:block" />
              <div className="min-w-0 flex-1">
                <Breadcrumbs crumbs={crumbs} />
              </div>
            </>
          )}
          <div className="ml-auto shrink-0">
            <AccountMenu />
          </div>
        </div>
        {subheader}
      </header>
      <main>{children}</main>
    </div>
  );
}
