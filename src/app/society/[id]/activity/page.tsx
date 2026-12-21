"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import { get, limitToLast, orderByKey, query, ref } from "firebase/database";
import { db } from "@/lib/firebase";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AppShell } from "@/components/AppShell";
import { Icon } from "@/components/Icon";
import { Alert, EmptyState, Field, PageHeader, PageLoader, Section } from "@/components/ui";
import { useSocietyAccess } from "@/context/SocietyAccess";
import { loadSocietyRecords } from "@/lib/access";
import {
  type AuditAction,
  type AuditEntity,
  type AuditEntry,
  AUDIT_ACTION_LABELS,
  AUDIT_ENTITY_LABELS,
  changedFields,
} from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";

const PAGE = 300;

const timeOf = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });

const show = (value: unknown): string => {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number" && value > 946684800000 && value < 4102444800000) {
    return formatDate(value);
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

export default function ActivityPage() {
  const params = useParams();
  const societyId = params.id as string;
  const access = useSocietyAccess(societyId);
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [error, setError] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [years, setYears] = useState<Record<string, string>>({});
  const [yearFilter, setYearFilter] = useState("all");
  const [entityFilter, setEntityFilter] = useState<"all" | AuditEntity>("all");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    if (!access.ownerId || !access.role) return;
    let cancelled = false;
    (async () => {
      try {
        const [snap, yearRecords] = await Promise.all([
          get(query(ref(db, `auditLog/${societyId}`), orderByKey(), limitToLast(limit))),
          loadSocietyRecords<{ year?: string }>("financialYears", societyId, access.ownerId as string),
        ]);
        if (cancelled) return;
        const list: AuditEntry[] = [];
        if (snap.exists()) {
          Object.entries(snap.val() as Record<string, Omit<AuditEntry, "id">>).forEach(([id, e]) => {
            list.push({ ...e, id, at: Number(e.at) || 0 });
          });
        }
        list.sort((a, b) => b.at - a.at || b.id.localeCompare(a.id));
        setEntries(list);
        const labels: Record<string, string> = {};
        yearRecords.forEach((y) => (labels[y.id] = y.year || ""));
        setYears(labels);
      } catch (e) {
        console.error("Error loading activity:", e);
        if (!cancelled) {
          setError("Couldn't load the activity log.");
          setEntries([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [access.ownerId, access.role, societyId, limit]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (entries || []).filter(
      (e) =>
        (yearFilter === "all" || e.yearId === yearFilter) &&
        (entityFilter === "all" || e.entity === entityFilter) &&
        (!q || `${e.summary} ${e.email}`.toLowerCase().includes(q)),
    );
  }, [entries, yearFilter, entityFilter, search]);

  const entityOptions = useMemo(
    () => Array.from(new Set((entries || []).map((e) => e.entity))).sort(),
    [entries],
  );

  const exportExcel = (kind: FileKind = "excel") =>
    saveTables(kind, 
      [
        {
          sheet: "Activity",
          title: [(access.society?.name as string) || "Society", "Activity log"],
          columns: [
            { header: "Date" },
            { header: "Time" },
            { header: "By" },
            { header: "Year" },
            { header: "What" },
            { header: "Action" },
            { header: "Details" },
          ],
          rows: visible.map((e) => [
            formatDate(e.at),
            timeOf(e.at),
            e.email,
            e.yearId ? years[e.yearId] || "" : "",
            AUDIT_ENTITY_LABELS[e.entity] || e.entity,
            AUDIT_ACTION_LABELS[e.action as AuditAction] || e.action,
            e.summary,
          ]),
        },
      ],
      fileName("Activity", (access.society?.name as string) || "Society"),
    );

  const loading = access.loading || (access.role && entries === null);

  return (
    <ProtectedRoute>
      <AppShell
        crumbs={[
          { label: "Societies", href: "/home" },
          { label: (access.society?.name as string) || "Society", href: `/society/${societyId}` },
          { label: "Activity" },
        ]}
      >
        <div className="page">
          <PageHeader
            title="Activity"
            description="Every change made to this society's books: who made it, when, and what changed. Entries can't be edited or deleted from here."
            back={{ href: `/society/${societyId}`, label: "Back to society" }}
            actions={
              entries && entries.length > 0 ? (
                <>
                <button type="button" className="btn btn-secondary" onClick={() => exportExcel("word")} title="Download as a Word file">
                  <Icon name="file" /> Word
                </button>
                <AutoDownload run={() => exportExcel("word")} />
                <button type="button" className="btn btn-secondary" onClick={() => exportExcel("excel")}>
                  <Icon name="download" /> Excel
                </button>
                </>
              ) : undefined
            }
          />
          {loading ? (
            <PageLoader />
          ) : !access.role ? (
            <Alert tone="warning" title="No access">
              {access.error || "This society hasn't been shared with you."}
            </Alert>
          ) : (
            <div className="space-y-4">
              {error && <Alert tone="danger">{error}</Alert>}
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Financial year" htmlFor="activity-year">
                  <select
                    id="activity-year"
                    className="input"
                    value={yearFilter}
                    onChange={(e) => setYearFilter(e.target.value)}
                  >
                    <option value="all">All years</option>
                    {Object.entries(years)
                      .sort((a, b) => b[1].localeCompare(a[1]))
                      .map(([id, label]) => (
                        <option key={id} value={id}>
                          FY {label}
                        </option>
                      ))}
                  </select>
                </Field>
                <Field label="Kind of change" htmlFor="activity-entity">
                  <select
                    id="activity-entity"
                    className="input"
                    value={entityFilter}
                    onChange={(e) => setEntityFilter(e.target.value as "all" | AuditEntity)}
                  >
                    <option value="all">Everything</option>
                    {entityOptions.map((k) => (
                      <option key={k} value={k}>
                        {AUDIT_ENTITY_LABELS[k] || k}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Search" htmlFor="activity-search">
                  <input
                    id="activity-search"
                    className="input"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Receipt no., name, email…"
                  />
                </Field>
              </div>

              <Section
                title="Changes"
                description={`${visible.length} shown · newest first`}
                flush
              >
                {visible.length === 0 ? (
                  <EmptyState
                    icon="clock"
                    title={entries && entries.length > 0 ? "Nothing matches" : "No changes recorded yet"}
                    description="Changes made from now on are listed here. Changes made before this log existed are not."
                  />
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {visible.map((e) => {
                      const diff = changedFields(e.before, e.after);
                      const expandable = diff.length > 0 || !!e.before || !!e.after;
                      return (
                        <li key={e.id} className="px-4 py-3 sm:px-5">
                          <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-4">
                            <div className="w-36 shrink-0 text-xs text-slate-500">
                              <div className="font-medium text-slate-700">{formatDate(e.at)}</div>
                              <div>{timeOf(e.at)}</div>
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="text-sm text-slate-900">
                                <span className="badge badge-slate mr-2">
                                  {AUDIT_ACTION_LABELS[e.action as AuditAction] || e.action}
                                </span>
                                {e.summary}
                              </p>
                              <p className="mt-0.5 text-xs text-slate-500">
                                {AUDIT_ENTITY_LABELS[e.entity] || e.entity}
                                {e.yearId && years[e.yearId] ? ` · FY ${years[e.yearId]}` : ""} · by{" "}
                                {e.email || "unknown"}
                              </p>
                              {expandable && (
                                <button
                                  type="button"
                                  className="link mt-1 text-xs"
                                  onClick={() => setOpen(open === e.id ? null : e.id)}
                                  aria-expanded={open === e.id}
                                >
                                  {open === e.id ? "Hide details" : "Show details"}
                                </button>
                              )}
                              {open === e.id && (
                                <div className="mt-2 overflow-x-auto">
                                  {diff.length > 0 ? (
                                    <table className="table text-xs">
                                      <thead>
                                        <tr>
                                          <th>Field</th>
                                          <th>Before</th>
                                          <th>After</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {diff.map((d) => (
                                          <tr key={d.field}>
                                            <td className="font-medium">{d.field}</td>
                                            <td className="max-w-xs break-words">{show(d.from)}</td>
                                            <td className="max-w-xs break-words">{show(d.to)}</td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  ) : (
                                    <p className="text-xs text-slate-500">No field-level details for this change.</p>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Section>
              {entries && entries.length >= limit && (
                <div className="text-center">
                  <button type="button" className="btn btn-secondary" onClick={() => setLimit((n) => n + PAGE)}>
                    Show older changes
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </AppShell>
    </ProtectedRoute>
  );
}
