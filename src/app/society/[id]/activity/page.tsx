"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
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
  saveChanges,
  saveErrorMessage,
} from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { keptYear, putBackUpdates } from "@/lib/yearRecord";
import { fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";

const PAGE = 300;

const timeOf = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });

/** The names of the fields as the forms have them; others are written out from their own name. */
const FIELD_LABELS: Record<string, string> = {
  joinDate: "Member since",
  exitDate: "Left / transferred on",
  flatNumber: "Flat number",
  contactNumber: "Contact number",
  email: "E-mail",
  transferBalance: "Balance on transfer",
  register: "Register details",
  memberNo: "Membership no.",
  admissionDate: "Admitted on",
  ageAtAdmission: "Age at admission",
  shareCertificateNo: "Certificate no.",
  shareFrom: "Distinctive nos. from",
  shareTo: "Distinctive nos. to",
  shares: "Number of shares",
  shareValue: "Total value of the shares (₹)",
  shareIssuedOn: "Certificate issued on",
  nominatedOn: "Nominated on",
  nominationRecordedOn: "Recorded by the committee on",
  cessationReason: "Reason for leaving",
  registrationNo: "Registration no.",
  gstin: "GSTIN",
  pan: "PAN",
  tan: "TAN",
  ifsc: "IFSC",
  upiId: "UPI ID",
  signatory: "Signed by",
  ownerName: "Secretary / contact person",
  incomeType: "Income head",
  expenseType: "Expense head",
  memberName: "Received from",
  transactionType: "Kind of entry",
  paymentMethod: "Paid by",
  clearedOn: "Cleared in the bank on",
  byEmail: "By",
};
/** Links between records: codes that say nothing to a reader. */
const isCode = (field: string) => /Id$/.test(field) && field !== "upiId";
const labelOf = (field: string) =>
  FIELD_LABELS[field] ||
  // "billNo" → "Bill no"; keys the app made up itself (a person's name, an id) stay as they are.
  (/^[a-z]+([A-Z][a-z]+)*$/.test(field) ? field.replace(/([A-Z])/g, " $1").toLowerCase().replace(/^./, (c) => c.toUpperCase()) : field);

const show = (value: unknown, field = ""): string => {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") {
    // Dates before 2000 (a founder member's admission) are known by their field.
    const isDate = /(date|on|at)$/i.test(field) && Math.abs(value) > 1e10;
    return isDate || (value > 946684800000 && value < 4102444800000) ? formatDate(value) : String(value);
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.map((v) => show(v)).join("; ") || "—";
  if (typeof value === "object") {
    return (
      Object.entries(value)
        .filter(([k, v]) => v !== null && v !== "" && v !== undefined && !isCode(k))
        .map(([k, v]) => `${labelOf(k)}: ${show(v, k)}`)
        .join(", ") || "—"
    );
  }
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
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [putBack, setPutBack] = useState<{ id: string; label: string } | null>(null);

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
  }, [access.ownerId, access.role, societyId, limit, version]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (entries || []).filter(
      (e) =>
        (yearFilter === "all" || e.yearId === yearFilter) &&
        (entityFilter === "all" || e.entity === entityFilter) &&
        (!q || `${e.summary} ${e.email}`.toLowerCase().includes(q)),
    );
  }, [entries, yearFilter, entityFilter, search]);

  /** Deleted years that can be put back: the log's latest deletion of each, while the year isn't there. */
  const deletedYears = useMemo(() => {
    const seen = new Set<string>();
    const found = new Map<string, NonNullable<ReturnType<typeof keptYear>>>();
    (entries || []).forEach((e) => {
      if (e.action !== "delete" || e.entity !== "year" || !e.entityId || seen.has(e.entityId)) return;
      seen.add(e.entityId);
      const year = keptYear(e);
      if (year && !(year.id in years)) found.set(e.id, year);
    });
    return found;
  }, [entries, years]);

  const putYearBack = async (year: NonNullable<ReturnType<typeof keptYear>>) => {
    setError("");
    setPutBack(null);
    if (Object.values(years).includes(year.label)) {
      setError(`There is another FY ${year.label} now. If the deleted one should come back, delete the other one first.`);
      return;
    }
    if (!window.confirm(`Put FY ${year.label} back, with its entries, as it was when it was deleted?`)) return;
    setBusy(true);
    try {
      await saveChanges(putBackUpdates(year), {
        societyId,
        yearId: year.id,
        action: "restore",
        entity: "year",
        entityId: year.id,
        summary: `Put financial year ${year.label} back, as it was when it was deleted`,
      });
      setPutBack({ id: year.id, label: year.label });
      setVersion((n) => n + 1);
    } catch (e) {
      setError(saveErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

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
              {putBack && (
                <Alert
                  tone="success"
                  title={`FY ${putBack.label} is back, with its entries`}
                  action={
                    <Link href={`/society/${societyId}/year/${putBack.id}`} className="btn btn-secondary btn-sm">
                      Open the year
                    </Link>
                  }
                >
                  The links and copies members were given have to be sent again.
                </Alert>
              )}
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
                      const diff = changedFields(e.before, e.after).filter(
                        (d) => !isCode(d.field) && show(d.from, d.field) !== show(d.to, d.field),
                      );
                      const deletedYear = deletedYears.get(e.id);
                      // A deleted year is kept in full: to be put back, not to be read here.
                      const expandable = !keptYear(e) && (diff.length > 0 || !!e.before || !!e.after);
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
                              {deletedYear && access.canManage && (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm mt-2"
                                  disabled={busy}
                                  onClick={() => putYearBack(deletedYear)}
                                >
                                  <Icon name="clock" /> Put FY {deletedYear.label} back
                                </button>
                              )}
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
                                          <th>What</th>
                                          <th>Before</th>
                                          <th>After</th>
                                        </tr>
                                      </thead>
                                      <tbody>
                                        {diff.map((d) => (
                                          <tr key={d.field}>
                                            <td className="font-medium">{labelOf(d.field)}</td>
                                            <td className="max-w-xs break-words">{show(d.from, d.field)}</td>
                                            <td className="max-w-xs break-words">{show(d.to, d.field)}</td>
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
