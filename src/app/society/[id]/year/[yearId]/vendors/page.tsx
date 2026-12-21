"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert, Badge, EmptyState, Field, PageHeader, PageLoader, Section } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate } from "@/lib/dateFormat";
import { formatMoney, monthName } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import {
  NATURE_LABELS,
  PAN_PATTERN,
  type TdsEntry,
  type TdsNature,
  type Vendor,
  type VendorKind,
  isNewAct,
  kindFromPan,
  returnDueDates,
  tdsMonths,
  vendorYear,
} from "@/lib/tds";
import { fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { useYearData } from "@/lib/useYearData";

const footerClass = "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end";

/** Heads that are never paid to a contractor or professional. */
const NO_TDS_HEADS = new Set([
  "Electric Bill",
  "Water Bill",
  "Property Tax",
  "N.A.Tax",
  "Fixed Deposit",
  "Contra",
  "Advance Return",
  "Electric Deposit",
  "Bank Charges",
  "TDS Paid",
  "Salary",
  "Sweeper Salary",
  "Security Guard Salary",
  "Pump Operator Salary",
  "Donation",
  "Conveyance",
]);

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

export default function VendorsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { canEditSociety } = useYearAccess();
  const [now] = useState(() => Date.now());
  const [form, setForm] = useState<VendorForm | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const range = getFinancialYearRange(data.year?.year);
  const yearStart = range?.start ?? 0;

  const entries = data.transactions as unknown as TdsEntry[];
  const perVendor = useMemo(() => vendorYear(data.vendors, entries, yearStart), [data.vendors, entries, yearStart]);
  const months = useMemo(() => tdsMonths(entries, now), [entries, now]);
  const unlinked = useMemo(
    () =>
      data.transactions.filter(
        (t) =>
          t.transactionType === "expense" &&
          !t.vendorId &&
          (Number(t.amount) || 0) >= 30000 &&
          !NO_TDS_HEADS.has(t.expenseType || ""),
      ),
    [data.transactions],
  );

  const deducted = months.reduce((s, m) => s + m.deducted, 0);
  const paid = months.reduce((s, m) => s + m.paid, 0);
  const interest = months.reduce((s, m) => s + m.interest, 0);
  const shortfalls = perVendor.filter((v) => v.expected - v.deducted > 1);
  const needsTan = !data.society.tan && (deducted > 0 || data.vendors.some((v) => v.nature !== "none"));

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
    };
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`societies/${societyId}/vendors/${id}`]: record },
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

  const removeVendor = async (v: Vendor) => {
    const used = data.transactions.filter((t) => t.vendorId === v.id).length;
    if (used) {
      alert(`${v.name} is on ${used} payment${used === 1 ? "" : "s"} this year. Change those first.`);
      return;
    }
    if (!window.confirm(`Delete ${v.name}? Payments of other years that name this vendor will show no vendor.`)) return;
    try {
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
          rows: perVendor.map((v) => [
            v.vendor.name,
            v.vendor.pan || "",
            NATURE_LABELS[v.vendor.nature],
            v.rule?.section || "",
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
          rows: months.map((m) => [monthName(m.month), m.deducted, formatDate(m.dueDate), m.paid, STATUS[m.status].label, m.interest || null]),
        },
      ],
      fileName("TDS", data.society.name || "society", data.year?.year || ""),
    );

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error}</Alert>
      </div>
    );
  }

  const newAct = isNewAct(yearStart);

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
        {months.some((m) => m.status === "unpaid" || m.status === "part") && (
          <Alert tone="danger" title="TDS not paid to the government">
            {months
              .filter((m) => m.status === "unpaid" || m.status === "part")
              .map((m) => `${monthName(m.month)}: ${formatMoney(m.deducted - m.paid)} (due ${formatDate(m.dueDate)})`)
              .join("; ")}
            . Pay it with challan ITNS 281 and enter the payment in Transactions under “TDS Paid”. Interest runs at 1.5% a
            month.
          </Alert>
        )}
        {shortfalls.length > 0 && (
          <Alert tone="warning" title="Less TDS deducted than the rules ask for">
            {shortfalls
              .map((v) => `${v.vendor.name}: deducted ${formatMoney(v.deducted)}, due ${formatMoney(v.expected)}`)
              .join("; ")}
            . Deduct the difference from the next bill.
          </Alert>
        )}
        {unlinked.length > 0 && (
          <Alert tone="info" title={`${unlinked.length} payment${unlinked.length === 1 ? "" : "s"} of ₹30,000 or more without a vendor`}>
            {unlinked
              .slice(0, 5)
              .map((t) => `${formatDate(t.date)} ${t.expenseType} ${formatMoney(Number(t.amount))}`)
              .join("; ")}
            {unlinked.length > 5 ? ` and ${unlinked.length - 5} more` : ""}. If these went to a contractor or professional,
            choose the vendor on the entry (Transactions → Edit) so TDS is tracked.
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
          {perVendor.length === 0 ? (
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
                  {perVendor.map((v) => (
                    <tr key={v.vendor.id}>
                      <td>
                        <div className="font-medium text-slate-900">{v.vendor.name}</div>
                        <div className="text-xs text-slate-500">
                          {v.vendor.pan ? `PAN ${v.vendor.pan}` : <span className="text-red-600">No PAN</span>}
                          {v.vendor.phone ? ` · ${v.vendor.phone}` : ""}
                        </div>
                      </td>
                      <td className="text-sm">
                        {v.rule ? `${v.rule.section}, ${v.rule.rate}%` : "No TDS"}
                        <div className="text-xs text-slate-500">{NATURE_LABELS[v.vendor.nature].split(" (")[0]}</div>
                      </td>
                      <td className="num">
                        {formatMoney(v.gross)}
                        <div className="text-xs text-slate-500">{v.payments} payment{v.payments === 1 ? "" : "s"}</div>
                      </td>
                      <td className="num">{v.deducted ? formatMoney(v.deducted) : "—"}</td>
                      <td className={`num ${v.expected - v.deducted > 1 ? "font-semibold text-red-600" : ""}`}>
                        {v.expected ? formatMoney(v.expected) : "—"}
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
                            <button
                              type="button"
                              className="btn btn-danger-ghost btn-icon btn-sm"
                              aria-label={`Delete ${v.vendor.name}`}
                              onClick={() => removeVendor(v.vendor)}
                            >
                              <Icon name="trash" />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section
          title="TDS month by month"
          description="TDS deducted in a month is paid by the 7th of the next month (30 April for March), with challan ITNS 281."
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
                      <td>{monthName(m.month)}</td>
                      <td className="num">{formatMoney(m.deducted)}</td>
                      <td>{formatDate(m.dueDate)}</td>
                      <td className="num">
                        {formatMoney(m.paid)}
                        {m.paidOn ? <div className="text-xs text-slate-500">{formatDate(m.paidOn)}</div> : null}
                      </td>
                      <td>
                        <Badge tone={STATUS[m.status].tone}>{STATUS[m.status].label}</Badge>
                      </td>
                      <td className="num">{m.interest ? formatMoney(m.interest) : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <Section title="Quarterly TDS statements (Form 26Q)" description="File each quarter's statement, then give vendors their TDS certificate (Form 16A) within 15 days.">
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
          <p className="mt-3 text-xs text-slate-500">
            {newAct
              ? "From FY 2026-27 TDS is under section 393 of the Income-tax Act, 2025; the rates and limits used here are those of the earlier sections 194C, 194J and 194-I."
              : "Rates and limits as in force from 1 April 2025."}{" "}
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
