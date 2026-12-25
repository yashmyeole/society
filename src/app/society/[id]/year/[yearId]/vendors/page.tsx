"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert, Badge, EmptyState, Field, PageHeader, PageLoader, Section } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { loadSocietyRecords, loadYearTransactions } from "@/lib/access";
import { isStored, newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { activeEntries } from "@/lib/entries";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney, monthName } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import {
  NATURE_LABELS,
  PAN_PATTERN,
  type TdsEntry,
  type TdsMonth,
  type TdsNature,
  type TdsRule,
  type Vendor,
  type VendorKind,
  isNewAct,
  kindFromPan,
  payeesWithoutVendor,
  paymentsWithoutVendor,
  returnDueDates,
  tdsList,
  tdsMonths,
  tdsAround,
  tdsPaidOver,
  tdsPapers,
  vendorYear,
} from "@/lib/tds";
import { fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { changedPaths } from "@/lib/updatePaths";
import { type YearTransaction, useYearData } from "@/lib/useYearData";

const footerClass = "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end";

type VendorForm = {
  id?: string;
  name: string;
  pan: string;
  kind: VendorKind;
  nature: TdsNature;
  phone: string;
  gstin: string;
  note: string;
};

const blankVendor: VendorForm = { name: "", pan: "", kind: "other", nature: "contractor", phone: "", gstin: "", note: "" };

const STATUS: Record<string, { label: string; tone: "green" | "amber" | "red" | "slate" }> = {
  "on-time": { label: "Paid on time", tone: "green" },
  late: { label: "Paid late", tone: "amber" },
  part: { label: "Partly paid", tone: "red" },
  unpaid: { label: "Not paid", tone: "red" },
  nil: { label: "Nil", tone: "slate" },
};
const statusOf = (m: TdsMonth) =>
  !m.overdue && (m.status === "unpaid" || m.status === "part") ? { label: m.status === "part" ? "Partly paid" : "To be paid", tone: "slate" as const } : STATUS[m.status];

/** Under the 2025 Act the challan and the statement ask for a payment code. */
const sectionText = (rule: TdsRule | null) => (rule ? `${rule.section}${rule.code ? `, code ${rule.code}` : ""}` : "");

export default function VendorsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { canEditSociety, ownerId } = useYearAccess();
  const [now] = useState(() => Date.now());
  const [form, setForm] = useState<VendorForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const range = getFinancialYearRange(data.year?.year);
  const yearStart = range?.start ?? 0;

  const entries = data.transactions as unknown as TdsEntry[];
  const perVendor = useMemo(() => vendorYear(data.vendors, entries, yearStart), [data.vendors, entries, yearStart]);
  // TDS of March is paid in April: that payment is in the next year's entries.
  const [later, setLater] = useState<{ yearId: string; entries: TdsEntry[]; failed?: boolean } | null>(null);
  const nextId = data.nextYear?.id;
  useEffect(() => {
    if (!nextId || !ownerId) return;
    let cancelled = false;
    loadYearTransactions<Omit<YearTransaction, "id">>([nextId], ownerId)
      .then((list) => {
        if (!cancelled) setLater({ yearId: nextId, entries: activeEntries(list) as unknown as TdsEntry[] });
      })
      .catch((e) => {
        console.error("Error loading next year's entries:", e);
        if (!cancelled) setLater({ yearId: nextId, entries: [], failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [nextId, ownerId]);
  const waiting = !!nextId && later?.yearId !== nextId;

  const owed = useMemo(() => tdsAround(data.year?.year, data.otherYears).owed, [data.year, data.otherYears]);
  const around = useMemo(() => ({ owed, later: later && later.yearId === nextId ? later.entries : [] }), [owed, later, nextId]);
  const months = useMemo(() => tdsMonths(entries, now, undefined, around), [entries, now, around]);
  const list = useMemo(() => tdsList(data.vendors, entries, yearStart, around), [data.vendors, entries, yearStart, around]);
  const paidOver = useMemo(() => tdsPaidOver(entries, owed), [entries, owed]);
  const unlinked = useMemo(() => paymentsWithoutVendor(data.transactions as unknown as TdsEntry[]), [data.transactions]);
  const regular = useMemo(() => payeesWithoutVendor(entries), [entries]);

  const papers = tdsPapers(yearStart);
  const newAct = isNewAct(yearStart);
  const yearOver = !!range && now >= range.end;
  // What an earlier year still owed has a row of its own, but isn't this year's TDS.
  const own = months.filter((m) => !m.earlier);
  const deducted = own.reduce((s, m) => s + m.deducted, 0);
  const paid = own.reduce((s, m) => s + m.paid, 0);
  // What an earlier year still owed is paid now, with its interest.
  const interest = months.reduce((s, m) => s + m.interest, 0);
  const unpaid = months.filter((m) => m.status === "unpaid" || m.status === "part");
  const overdue = unpaid.filter((m) => m.overdue);
  const toPay = unpaid.filter((m) => !m.overdue);
  const shown = perVendor.filter((v) => !v.vendor.unused || v.payments > 0);
  const notUsed = perVendor.filter((v) => v.vendor.unused && !v.payments);
  const shortfalls = perVendor.filter((v) => v.expected - v.deducted > 1);
  const tdsNeeded = months.some((m) => m.deducted > 0) || perVendor.some((v) => v.expected > 0);
  const needsTan = !data.society.tan && tdsNeeded;
  // Not where the auditor has to say whether tax was due.
  const noTanYet =
    !data.society.tan &&
    !tdsNeeded &&
    !unlinked.length &&
    !regular.length &&
    perVendor.some((v) => v.rule && !v.vendor.unused) &&
    !perVendor.some((v) => v.rule?.unsure && v.payments > 0);
  const monthLabel = (m: TdsMonth) => `${monthName(m.month)}${m.earlier ? " (last year)" : ""}`;

  const saveVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const pan = form.pan.trim().toUpperCase();
    if (!form.name.trim()) {
      setError("Enter the name.");
      return;
    }
    if (pan && !PAN_PATTERN.test(pan)) {
      setError("The PAN should look like ABCDE1234F (5 letters, 4 digits, 1 letter).");
      return;
    }
    const id = form.id || newKey(`societies/${societyId}/vendors`);
    const path = `societies/${societyId}/vendors/${id}`;
    const before = data.vendors.find((v) => v.id === id);
    const record = {
      name: form.name.trim(),
      pan,
      kind: kindFromPan(pan) || form.kind,
      nature: form.nature,
      phone: form.phone.trim(),
      gstin: form.gstin.trim().toUpperCase(),
      note: form.note.trim(),
      createdAt: before?.createdAt || Date.now(),
      ...(before?.unused ? { unused: true } : {}),
    };
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        // Only what changed: the rest may have been saved on another computer meanwhile.
        before && (await isStored(path)) ? changedPaths(path, before, { ...before, ...record }) : { [path]: record },
        {
          societyId,
          yearId,
          action: before ? "update" : "create",
          entity: "vendor",
          entityId: id,
          summary: `${before ? "Changed" : "Added"} vendor ${record.name}${record.pan ? ` (PAN ${record.pan})` : ""}`,
          before: before || null,
          after: record,
        },
      );
      setForm(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  /** A vendor any year has paid keeps the name and PAN that year's TDS papers need: only taken off the list. */
  const removeVendor = async (v: Vendor) => {
    if (!ownerId) return;
    try {
      const years = await loadSocietyRecords<{ year?: string }>("financialYears", societyId, ownerId);
      const all = await loadYearTransactions<{ vendorId?: string | null; yearId?: string }>(years.map((y) => y.id), ownerId);
      const used = years.filter((y) => all.some((t) => t.vendorId === v.id && t.yearId === y.id)).map((y) => `FY ${y.year || ""}`).sort();
      if (used.length) {
        if (
          window.confirm(
            `${v.name} has payments in ${used.join(", ")}, so the name and PAN are kept for the TDS papers.\n\nMark ${v.name} as no longer used? It is then not offered for new payments.`,
          )
        ) {
          await markUnused(v, true);
        }
        return;
      }
      if (!window.confirm(`Delete ${v.name}? No year has a payment to this vendor.`)) return;
      await saveChanges(
        { [`societies/${societyId}/vendors/${v.id}`]: null },
        {
          societyId,
          yearId,
          action: "delete",
          entity: "vendor",
          entityId: v.id,
          summary: `Deleted vendor ${v.name}`,
          before: v,
        },
      );
      data.reload();
    } catch (err) {
      alert(saveErrorMessage(err));
    }
  };

  const markUnused = async (v: Vendor, unused: boolean) => {
    try {
      await saveChanges(
        { [`societies/${societyId}/vendors/${v.id}/unused`]: unused || null },
        {
          societyId,
          yearId,
          action: "update",
          entity: "vendor",
          entityId: v.id,
          summary: `${v.name}: ${unused ? "marked as no longer used" : "in use again"}`,
          before: { unused: !!v.unused },
          after: { unused },
        },
      );
      data.reload();
    } catch (err) {
      alert(saveErrorMessage(err));
    }
  };

  const exportExcel = (kind: FileKind = "excel") =>
    saveTables(kind, 
      [
        {
          sheet: "Vendors",
          title: [data.society.name || "Society", `Payments and TDS – FY ${data.year?.year || ""}`],
          columns: [
            { header: "Vendor", width: 28 },
            { header: "PAN", width: 14 },
            { header: "Kind of payment", width: 30 },
            { header: "Section", width: 18 },
            { header: "Bills (before TDS)", width: 18, money: true },
            { header: "TDS deducted", width: 16, money: true },
            { header: "TDS by the rules", width: 16, money: true },
          ],
          rows: shown.map((v) => [
            v.vendor.name,
            v.vendor.pan || "",
            NATURE_LABELS[v.vendor.nature],
            sectionText(v.rule),
            v.gross,
            v.deducted,
            v.expected,
          ]),
        },
        {
          sheet: "TDS by month",
          title: [data.society.name || "Society", `TDS deducted and paid – FY ${data.year?.year || ""}`],
          columns: [
            { header: "Month", width: 16 },
            { header: "Deducted", width: 14, money: true },
            { header: "Pay by", width: 12 },
            { header: "Paid", width: 14, money: true },
            { header: "Status", width: 14 },
            { header: "Interest (est.)", width: 14, money: true },
          ],
          rows: months.map((m) => [monthLabel(m), m.deducted, formatDate(m.dueDate), m.paid, statusOf(m).label, m.interest || null]),
        },
        {
          sheet: "TDS list",
          title: [data.society.name || "Society", `TDS for the quarterly statements (${papers.statement}) – FY ${data.year?.year || ""}`],
          columns: [
            { header: "Quarter", width: 10 },
            { header: "Vendor", width: 28 },
            { header: "PAN", width: 14 },
            { header: "Section", width: 26 },
            { header: "Date", width: 12 },
            { header: "Bill", width: 14, money: true },
            { header: "Bill without GST", width: 16, money: true },
            { header: "TDS", width: 12, money: true },
            { header: "Paid to govt. on", width: 14 },
            { header: "Challan (from the notes)", width: 40 },
          ],
          rows: list.map((t) => [
            t.quarter,
            t.name,
            t.pan,
            t.code ? `${t.section}, code ${t.code}` : t.section,
            formatDate(t.date),
            t.bill,
            t.value,
            t.tds,
            t.paidOn ? formatDate(t.paidOn) : "Not paid",
            t.challan,
          ]),
        },
      ],
      fileName("TDS", data.society.name || "society", data.year?.year || ""),
    );

  if (data.loading || waiting) return <div className="page"><PageLoader /></div>;
  if (data.error) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error}</Alert>
      </div>
    );
  }

  return (
    <div className="page">
      <PageHeader
        title="Vendors & TDS"
        description="Contractors, professionals and landlords the society pays, the TDS to hold back from their bills, and paying it to the government on time."
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => exportExcel("word")} title="Download as a Word file">
              <Icon name="file" /> Word
            </button>
            <AutoDownload run={() => exportExcel("word")} />
            <button type="button" className="btn btn-secondary" onClick={() => exportExcel("excel")}>
              <Icon name="download" /> Excel
            </button>
            {canEditSociety && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setError("");
                  setForm(blankVendor);
                }}
              >
                <Icon name="plus" /> Add vendor
              </button>
            )}
          </>
        }
      />
      <div className="space-y-5">
        {needsTan && (
          <Alert
            tone="warning"
            title="Add the society's TAN"
            action={
              <Link href={`/society/${societyId}`} className="btn btn-secondary btn-sm">
                Society details
              </Link>
            }
          >
            A TAN is needed to deduct TDS, pay it and file the quarterly TDS statement.
          </Alert>
        )}
        {later?.failed && (
          <Alert tone="danger">
            The next year&apos;s entries couldn&apos;t be read, so TDS paid in April may show as not paid. Please refresh the page.
          </Alert>
        )}
        {overdue.length > 0 && (
          <Alert tone="danger" title="TDS not paid to the government: late">
            {overdue.map((m) => `${monthLabel(m)}: ${formatMoney(m.deducted - m.paid)} (was due ${formatDate(m.dueDate)})`).join("; ")}. Pay
            it now with interest, with challan {papers.challan}
            {newAct && overdue.some((m) => m.earlier) ? " (ITNS 281 for TDS held back before 1 April 2026)" : ""}, and enter the
            payment in Money in &amp; out under “TDS Paid”. Interest runs at 1.5% a month.
          </Alert>
        )}
        {toPay.length > 0 && (
          <Alert tone="info" title="TDS to pay to the government">
            {toPay.map((m) => `${monthLabel(m)}: ${formatMoney(m.deducted - m.paid)} by ${formatDate(m.dueDate)}`).join("; ")}. Pay it with
            challan {papers.challan}
            {newAct && toPay.some((m) => m.earlier) ? " (ITNS 281 for TDS held back before 1 April 2026)" : ""}, then enter the
            payment in Money in &amp; out under “TDS Paid”.
          </Alert>
        )}
        {paidOver > 0 && (
          <Alert tone="warning" title={`${formatMoney(paidOver)} more was paid as TDS than was held back by then`}>
            If this is interest or a late fee, change the “TDS Paid” entry to only the tax and add the rest as a separate
            expense: type “Interest on TDS” as the expense head and choose Add. If the TDS is missing on a payment to a vendor, add it there (Money in &amp; out →
            Edit).
          </Alert>
        )}
        {shortfalls.length > 0 && (
          <Alert tone="warning" title="Less TDS deducted than the rules ask for">
            {shortfalls
              .map((v) => `${v.vendor.name}: deducted ${formatMoney(v.deducted)}, due ${formatMoney(v.expected)}`)
              .join("; ")}
            .{" "}
            {yearOver
              ? "The society may have to pay this difference with interest. If the vendor has already paid the tax, ask your CA about the certificate for it."
              : "Deduct the difference from the next bill."}
          </Alert>
        )}
        {unlinked.length > 0 && (
          <Alert tone="info" title={`${unlinked.length} payment${unlinked.length === 1 ? "" : "s"} of ₹30,000 or more without a vendor`}>
            {unlinked
              .slice(0, 5)
              .map((t) => `${formatDate(t.date)} ${t.expenseType} ${formatMoney(Number(t.amount))}`)
              .join("; ")}
            {unlinked.length > 5 ? ` and ${unlinked.length - 5} more` : ""}. If these went to a contractor or professional,
            choose the vendor on the entry (Money in &amp; out → Edit) so TDS is tracked.
          </Alert>
        )}
        {regular.length > 0 && (
          <Alert tone="info" title="Over ₹1,00,000 this year without a vendor">
            {regular
              .slice(0, 5)
              .map((p) => `${p.name} ${formatMoney(p.total)}`)
              .join("; ")}
            {regular.length > 5 ? ` and ${regular.length - 5} more` : ""}. Is any of this paid to a contractor or an agency, for
            example for security or housekeeping? Then TDS is needed: add the vendor here and choose it on the entries. Salaries
            to the society&apos;s own staff need no vendor.
          </Alert>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="card p-4">
            <p className="text-sm text-slate-500">TDS deducted</p>
            <p className="tabular text-xl font-bold text-slate-900">{formatMoney(deducted)}</p>
          </div>
          <div className="card p-4">
            <p className="text-sm text-slate-500">Paid to the government</p>
            <p className="tabular text-xl font-bold text-slate-900">{formatMoney(paid)}</p>
          </div>
          <div className="card p-4">
            <p className="text-sm text-slate-500">Interest for late payment (estimate)</p>
            <p className={`tabular text-xl font-bold ${interest ? "text-red-600" : "text-slate-900"}`}>{formatMoney(interest)}</p>
          </div>
        </div>

        <Section title="Vendors" description={`Payments in FY ${data.year?.year} and the TDS on them.`} flush>
          {shown.length === 0 ? (
            <EmptyState
              icon="users"
              title="No vendors yet"
              description="Add the contractors (repairs, painting, security, housekeeping), professionals (auditor, lawyer, architect) and landlords the society pays."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Vendor</th>
                    <th>TDS</th>
                    <th className="num">Bills</th>
                    <th className="num">TDS deducted</th>
                    <th className="num">By the rules</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((v) => (
                    <tr key={v.vendor.id}>
                      <td>
                        <div className="font-medium text-slate-900">
                          {v.vendor.name}
                          {v.vendor.unused ? <span className="font-normal text-slate-500"> (no longer used)</span> : null}
                        </div>
                        <div className="text-xs text-slate-500">
                          {v.vendor.pan ? `PAN ${v.vendor.pan}` : <span className="text-red-600">No PAN</span>}
                          {v.vendor.phone ? ` · ${v.vendor.phone}` : ""}
                        </div>
                      </td>
                      <td className="text-sm">
                        {v.rule ? `${sectionText(v.rule)}, ${v.rule.rate}%` : "No TDS"}
                        <div className="text-xs text-slate-500">{NATURE_LABELS[v.vendor.nature].split(" (")[0]}</div>
                      </td>
                      <td className="num">
                        {formatMoney(v.gross)}
                        <div className="text-xs text-slate-500">{v.payments} payment{v.payments === 1 ? "" : "s"}</div>
                      </td>
                      <td className="num">{v.deducted ? formatMoney(v.deducted) : "—"}</td>
                      <td className={`num ${v.expected - v.deducted > 1 ? "font-semibold text-red-600" : ""}`}>
                        {v.rule?.unsure ? "ask the auditor" : v.expected ? formatMoney(v.expected) : "—"}
                      </td>
                      <td className="w-px whitespace-nowrap">
                        {canEditSociety && (
                          <>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon btn-sm"
                              aria-label={`Edit ${v.vendor.name}`}
                              onClick={() => {
                                setError("");
                                setForm({
                                  id: v.vendor.id,
                                  name: v.vendor.name,
                                  pan: v.vendor.pan || "",
                                  kind: v.vendor.kind,
                                  nature: v.vendor.nature,
                                  phone: v.vendor.phone || "",
                                  gstin: v.vendor.gstin || "",
                                  note: v.vendor.note || "",
                                });
                              }}
                            >
                              <Icon name="edit" />
                            </button>
                            {v.vendor.unused ? (
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => markUnused(v.vendor, false)}>
                                Use again
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn btn-danger-ghost btn-icon btn-sm"
                                aria-label={`Delete ${v.vendor.name}`}
                                onClick={() => removeVendor(v.vendor)}
                              >
                                <Icon name="trash" />
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {(noTanYet || notUsed.length > 0) && (
            <div className="space-y-1 px-4 py-3 text-xs text-slate-500 sm:px-5">
              {noTanYet && <p>No TDS is needed {yearOver ? "for this year" : "so far this year"}, so no TAN is needed.</p>}
              {notUsed.length > 0 && (
                <p>
                  No longer used:{" "}
                  {notUsed.map((v, i) => (
                    <Fragment key={v.vendor.id}>
                      {i ? "; " : ""}
                      {v.vendor.name}
                      {canEditSociety && (
                        <>
                          {" "}
                          <button type="button" className="link" onClick={() => markUnused(v.vendor, false)}>
                            use again
                          </button>
                        </>
                      )}
                    </Fragment>
                  ))}
                </p>
              )}
            </div>
          )}
        </Section>

        <Section
          title="TDS month by month"
          description={`TDS deducted in a month is paid by the 7th of the next month (30 April for March), with challan ${papers.challan}.`}
          flush
        >
          {months.length === 0 ? (
            <p className="px-4 py-4 text-sm text-slate-500 sm:px-5">No TDS deducted this year.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th className="num">Deducted</th>
                    <th>Pay by</th>
                    <th className="num">Paid</th>
                    <th>Status</th>
                    <th className="num">Interest</th>
                  </tr>
                </thead>
                <tbody>
                  {months.map((m) => (
                    <tr key={m.key}>
                      <td>{monthLabel(m)}</td>
                      <td className="num">{formatMoney(m.deducted)}</td>
                      <td>{formatDate(m.dueDate)}</td>
                      <td className="num">
                        {formatMoney(m.paid)}
                        {m.paidOn ? <div className="text-xs text-slate-500">{formatDate(m.paidOn)}</div> : null}
                      </td>
                      <td>
                        <Badge tone={statusOf(m).tone}>{statusOf(m).label}</Badge>
                      </td>
                      <td className="num">{m.interest ? formatMoney(m.interest) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section
          title={`Quarterly TDS statements (${papers.statement})`}
          description={`File each quarter's statement by its date, then give vendors their TDS certificate (${papers.certificate}) within 15 days. The list below is also in the Excel file, for whoever files it.`}
        >
          <ul className="grid gap-2 sm:grid-cols-2">
            {returnDueDates(yearStart).map((q) => (
              <li key={q.quarter} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-sm">
                <span>{q.quarter}</span>
                <span className={q.due < now ? "text-slate-500" : "font-medium text-slate-900"}>
                  by {formatDate(q.due)}
                </span>
              </li>
            ))}
          </ul>
          {list.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Vendor</th>
                    <th>Date</th>
                    <th className="num">Bill</th>
                    <th className="num">TDS</th>
                    <th>Paid to the government</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((t, i) => (
                    <Fragment key={t.id}>
                      {t.quarter !== list[i - 1]?.quarter && (
                        <tr className="bg-slate-50">
                          <td colSpan={5} className="font-semibold text-slate-900">
                            {t.quarter}
                          </td>
                        </tr>
                      )}
                      <tr>
                        <td>
                          <div className="font-medium text-slate-900">{t.name || "No name"}</div>
                          <div className="text-xs text-slate-500">
                            {t.pan ? `PAN ${t.pan}` : <span className="text-red-600">No PAN</span>}
                            {t.section ? ` · ${t.section}` : ""}
                            {t.code ? `, code ${t.code}` : ""}
                          </div>
                        </td>
                        <td>{formatDate(t.date)}</td>
                        <td className="num">
                          {formatMoney(t.bill)}
                          {t.value !== t.bill && <div className="text-xs text-slate-500">{formatMoney(t.value)} without GST</div>}
                        </td>
                        <td className="num">{formatMoney(t.tds)}</td>
                        <td>
                          {t.paidOn ? formatDate(t.paidOn) : "Not paid"}
                          {t.challan && <div className="text-xs text-slate-500">{t.challan}</div>}
                        </td>
                      </tr>
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-slate-500">
            {newAct
              ? "From FY 2026-27 TDS is under section 393 of the Income-tax Act, 2025, with a payment code for the challan and the statement. The rates and limits are those of the earlier sections 194C, 194J and 194-I."
              : yearStart >= new Date(2025, 3, 1).getTime()
                ? "Rates and limits as in force from 1 April 2025."
                : yearStart >= new Date(2021, 3, 1).getTime()
                  ? "Rates and limits as in force before 1 April 2025."
                  : "Rates and limits were different before April 2021: check this year's TDS with the auditor."}{" "}
            Late filing costs ₹200 a day. Check unusual cases with the society&apos;s auditor.
          </p>
        </Section>
      </div>

      <Modal isOpen={form !== null} onClose={() => setForm(null)} title={form?.id ? "Edit vendor" : "Add vendor"} size="lg">
        {form && (
          <form onSubmit={saveVendor} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" htmlFor="v-name" required>
                <input id="v-name" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </Field>
              <Field label="PAN" htmlFor="v-pan" hint="Without a PAN, TDS is 20%.">
                <input
                  id="v-pan"
                  className="input uppercase"
                  value={form.pan}
                  maxLength={10}
                  onChange={(e) => {
                    const pan = e.target.value.toUpperCase();
                    setForm({ ...form, pan, kind: kindFromPan(pan) || form.kind });
                  }}
                />
              </Field>
              <Field label="Kind of payment" htmlFor="v-nature">
                <select
                  id="v-nature"
                  className="input"
                  value={form.nature}
                  onChange={(e) => setForm({ ...form, nature: e.target.value as TdsNature })}
                >
                  {(Object.keys(NATURE_LABELS) as TdsNature[]).map((n) => (
                    <option key={n} value={n}>
                      {NATURE_LABELS[n]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Vendor is" htmlFor="v-kind" hint={kindFromPan(form.pan) ? "Read from the PAN." : undefined}>
                <select
                  id="v-kind"
                  className="input"
                  value={form.kind}
                  disabled={!!kindFromPan(form.pan)}
                  onChange={(e) => setForm({ ...form, kind: e.target.value as VendorKind })}
                >
                  <option value="individual">An individual or HUF</option>
                  <option value="other">A company, firm or other</option>
                </select>
              </Field>
              <Field label="Phone" htmlFor="v-phone">
                <input id="v-phone" className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </Field>
              <Field label="GSTIN" htmlFor="v-gstin">
                <input id="v-gstin" className="input uppercase" value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} />
              </Field>
            </div>
            <Field label="Notes" htmlFor="v-note">
              <input id="v-note" className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </Field>
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setForm(null)}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        )}
      </Modal>
      <p className="mt-4 text-xs text-slate-500">
        TDS held back shows in the{" "}
        <Link className="link" href={`${base}/accounts?view=bs`}>
          balance sheet
        </Link>{" "}
        as owed to the government until a “TDS Paid” entry pays it.
      </p>
    </div>
  );
}
