"use client";

import { type ReactNode, createContext, useId } from "react";
import Link from "next/link";
import { Icon, type IconName } from "@/components/Icon";

/**
 * Shared building blocks. Every page uses the same few pieces so the app
 * looks and reads the same everywhere:
 *
 *   <PageHeader title="Members" description="…" actions={<button…/>} />
 *   <StatCard label="Income" value="₹1,200.00" tone="green" />
 *   <Section title="Bank" actions={…}>…</Section>
 *   <EmptyState icon="users" title="No members yet" action={…} />
 */

export function PageHeader({
  title,
  description,
  actions,
  back,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  /** Optional small back link above the title. */
  back?: { href: string; label: string };
}) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {back && (
          <Link
            href={back.href}
            className="mb-2 inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-900"
          >
            <Icon name="arrowLeft" className="h-4 w-4" />
            {back.label}
          </Link>
        )}
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[1.75rem]">
          {title}
        </h1>
        {description && (
          <p className="mt-1 max-w-3xl text-sm text-slate-600 sm:text-[0.9375rem]">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2 sm:justify-end">
          {actions}
        </div>
      )}
    </div>
  );
}

type Tone = "default" | "green" | "red" | "blue" | "amber";

const toneText: Record<Tone, string> = {
  default: "text-slate-900",
  green: "text-emerald-600",
  red: "text-red-600",
  blue: "text-blue-600",
  amber: "text-amber-600",
};

const toneIcon: Record<Tone, string> = {
  default: "bg-slate-100 text-slate-600",
  green: "bg-emerald-50 text-emerald-600",
  red: "bg-red-50 text-red-600",
  blue: "bg-blue-50 text-blue-600",
  amber: "bg-amber-50 text-amber-600",
};

export function StatCard({
  label,
  value,
  hint,
  tone = "default",
  icon,
  children,
}: {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  tone?: Tone;
  icon?: IconName;
  children?: ReactNode;
}) {
  return (
    <div className="card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-medium text-slate-500">{label}</p>
        {icon && (
          <span
            className={`flex h-8 w-8 items-center justify-center rounded-lg ${toneIcon[tone]}`}
          >
            <Icon name={icon} className="h-4 w-4" />
          </span>
        )}
      </div>
      <p
        className={`tabular mt-1 text-xl font-bold sm:text-2xl ${toneText[tone]}`}
      >
        {value}
      </p>
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      {children}
    </div>
  );
}

export function Section({
  id,
  title,
  description,
  actions,
  children,
  flush = false,
  className = "",
}: {
  /** For links to this part of the page. */
  id?: string;
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  /** No padding around the body (for tables that run edge to edge). */
  flush?: boolean;
  className?: string;
}) {
  return (
    <section id={id} className={`card scroll-mt-40 overflow-hidden ${className}`}>
      {(title || actions) && (
        <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div className="min-w-0">
            {title && (
              <h2 className="text-base font-semibold text-slate-900">
                {title}
              </h2>
            )}
            {description && (
              <p className="mt-0.5 text-sm text-slate-500">{description}</p>
            )}
          </div>
          {actions && (
            <div className="flex flex-wrap items-center gap-2">{actions}</div>
          )}
        </div>
      )}
      <div className={flush ? "" : "p-4 sm:p-5"}>{children}</div>
    </section>
  );
}

export function EmptyState({
  icon = "info",
  title,
  description,
  action,
}: {
  icon?: IconName;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
        <Icon name={icon} className="h-6 w-6" />
      </span>
      <p className="text-base font-semibold text-slate-900">{title}</p>
      {description && (
        <p className="mt-1 max-w-md text-sm text-slate-500">{description}</p>
      )}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Spinner({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <span
      className={`inline-block animate-spin rounded-full border-2 border-slate-300 border-t-blue-600 ${className}`}
      role="status"
      aria-label="Loading"
    />
  );
}

export function PageLoader({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex min-h-[40vh] flex-col items-center justify-center gap-3 text-sm text-slate-500">
      <Spinner className="h-8 w-8" />
      {label}
    </div>
  );
}

export function Badge({
  tone = "slate",
  children,
}: {
  tone?: "slate" | "blue" | "green" | "red" | "amber";
  children: ReactNode;
}) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function Alert({
  tone = "info",
  title,
  children,
  action,
}: {
  tone?: "info" | "warning" | "danger" | "success";
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
}) {
  const icon: IconName =
    tone === "success" ? "check" : tone === "info" ? "info" : "alert";
  return (
    <div className={`alert alert-${tone} flex-wrap sm:flex-nowrap`} role="status">
      <Icon name={icon} className="mt-0.5 h-5 w-5" />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={title ? "mt-0.5" : ""}>{children}</div>}
      </div>
      {/* On a phone the buttons go below, so that the text keeps its width. */}
      {action && <div className="w-full pl-8 sm:w-auto sm:shrink-0 sm:self-center sm:pl-0">{action}</div>}
    </div>
  );
}

/** The id a control of ours takes when its Field names none, so that a click on the label opens it and a screen reader says it. */
export const FieldId = createContext<string | undefined>(undefined);

/** Label + control + optional hint/error, for forms. */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  required,
  children,
}: {
  label: ReactNode;
  htmlFor?: string;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  children: ReactNode;
}) {
  const own = useId();
  return (
    <div>
      <label className="label" htmlFor={htmlFor ?? own}>
        {label}
        {required && <span className="ml-0.5 text-red-600">*</span>}
      </label>
      <FieldId.Provider value={htmlFor ?? own}>{children}</FieldId.Provider>
      {error ? (
        <p className="mt-1.5 text-xs font-medium text-red-600">{error}</p>
      ) : (
        hint && <p className="hint">{hint}</p>
      )}
    </div>
  );
}
