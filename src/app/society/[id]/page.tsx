"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { useRouter, useParams } from "next/navigation";
import { ref, get } from "firebase/database";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { useSocietyAccess } from "@/context/SocietyAccess";
import { ROLE_LABELS, loadSocietyRecords, loadYearTransactions } from "@/lib/access";
import { newKey, saveChanges, saveErrorMessage, under } from "@/lib/audit";
import { removePublicCopies } from "@/lib/publicCopies";
import { PAN_PATTERN, TAN_PATTERN } from "@/lib/tds";
import { Modal } from "@/components/Modal";
import { SharingCard } from "@/components/SharingCard";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AppShell } from "@/components/AppShell";
import { Icon, type IconName } from "@/components/Icon";
import { Alert, EmptyState, Field, PageHeader, PageLoader } from "@/components/ui";
import { carriedFromRecords, openingFields } from "@/lib/carryForward";
import { formatDate } from "@/lib/dateFormat";
import { financialYearChoices, nextFinancialYearLabel } from "@/lib/format";
import { findPreviousYear, getFinancialYearStart } from "@/lib/memberDues";
import {
  type SocietyProfile,
  INDIAN_STATES,
  SOCIETY_PROFILE_FIELDS,
  checkPaymentDetails,
  hasPaymentDetails,
  normaliseSociety,
} from "@/lib/society";
import { loadYearRecords } from "@/lib/useYearData";
import type { EntryLike } from "@/lib/entries";
import { namesYear, yearContents } from "@/lib/yearRecord";

interface FinancialYear {
  id: string;
  year: string;
  createdAt: number;
  locked: boolean;
}

type Society = SocietyProfile & { id: string };

const DETAIL_GROUPS: Array<{
  title: string;
  fields: Array<{
    key: keyof SocietyProfile;
    label: string;
    placeholder?: string;
    hint?: string;
    wide?: boolean;
  }>;
}> = [
  {
    title: "Society",
    fields: [
      { key: "name", label: "Society name", wide: true },
      { key: "address", label: "Address", wide: true },
      { key: "registrationNo", label: "Registration no.", placeholder: "e.g. TNA/HSG/(TC)/1234/2005" },
      { key: "state", label: "State", hint: "Decides which rules the app shows (e.g. interest cap)." },
      { key: "contactNumber", label: "Office / contact number" },
      { key: "gstin", label: "GSTIN (if registered)", placeholder: "Leave empty if not registered" },
      { key: "pan", label: "PAN", placeholder: "e.g. AAAAS1234A" },
      { key: "tan", label: "TAN (for TDS)", placeholder: "e.g. MUMS12345A", hint: "Needed to deduct TDS from contractors and pay it." },
    ],
  },
  {
    title: "Bank and UPI – printed on bills",
    fields: [
      { key: "bankAccountName", label: "Account name", placeholder: "As in the bank" },
      { key: "bankAccountNumber", label: "Account number" },
      { key: "ifsc", label: "IFSC", placeholder: "e.g. ABCD0123456" },
      { key: "bankName", label: "Bank and branch" },
      { key: "upiId", label: "UPI ID", placeholder: "e.g. society@okbank" },
      { key: "signatory", label: "Signed by", placeholder: "e.g. Hon. Treasurer" },
    ],
  },
];

export default function SocietyPage() {
  const params = useParams();
  const societyId = params.id as string;
  const [society, setSociety] = useState<Society | null>(null);
  const [years, setYears] = useState<FinancialYear[]>([]);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isDeleteConfirmOpen, setIsDeleteConfirmOpen] = useState(false);
  const [yearToDelete, setYearToDelete] = useState<{
    id: string;
    year: string;
  } | null>(null);
  const [year, setYear] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [addError, setAddError] = useState("");
  const [deleteError, setDeleteError] = useState("");
  /** What the year to delete holds; null while it is being read. */
  const [contents, setContents] = useState<{ yearId: string; lines: string[]; entries: number } | null>(null);
  /** Its name, typed to delete a year that has entries. */
  const [typedYear, setTypedYear] = useState("");
  const { user } = useAuth();
  const router = useRouter();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [details, setDetails] = useState<SocietyProfile>(normaliseSociety(null));
  const [savingDetails, setSavingDetails] = useState(false);
  const [detailsError, setDetailsError] = useState("");

  const openDetails = () => {
    setDetails(normaliseSociety(society));
    setDetailsError("");
    setDetailsOpen(true);
  };

  const saveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = normaliseSociety(details);
    if (!clean.name) {
      setDetailsError("Please enter the society name.");
      return;
    }
    if (clean.pan && !PAN_PATTERN.test(clean.pan)) {
      setDetailsError("The PAN should look like AAAAS1234A (5 letters, 4 digits, 1 letter).");
      return;
    }
    if (clean.tan && !TAN_PATTERN.test(clean.tan)) {
      setDetailsError("The TAN should look like MUMS12345A (4 letters, 5 digits, 1 letter).");
      return;
    }
    const problem = checkPaymentDetails(clean);
    if (problem) {
      setDetailsError(problem);
      return;
    }
    setSavingDetails(true);
    setDetailsError("");
    try {
      const values: Record<string, string> = {};
      const before: Record<string, string> = {};
      SOCIETY_PROFILE_FIELDS.forEach((key) => {
        values[key] = clean[key];
        before[key] = society ? society[key] : "";
      });
      await saveChanges(under(`societies/${societyId}`, values), {
        societyId,
        action: "update",
        entity: "society",
        entityId: societyId,
        summary: `Changed society details of ${clean.name}`,
        before,
        after: values,
      });
      setSociety((prev) => (prev ? { ...prev, ...clean } : prev));
      setDetailsOpen(false);
    } catch (error) {
      console.error("Error saving society details:", error);
      setDetailsError(saveErrorMessage(error));
    } finally {
      setSavingDetails(false);
    }
  };

  const access = useSocietyAccess(societyId);
  const ownerId = access.ownerId;

  useEffect(() => {
    fetchSocietyAndYears();
  }, [ownerId, societyId]);

  const fetchSocietyAndYears = async () => {
    if (!ownerId || !societyId) return;

    try {
      setLoading(true);

      // Fetch society
      const societyRef = ref(db, `societies/${societyId}`);
      const societySnapshot = await get(societyRef);
      if (societySnapshot.exists()) {
        setSociety({
          id: societyId,
          ...normaliseSociety(societySnapshot.val()),
        });
      }

      // Fetch financial years
      const records = await loadSocietyRecords<{ year?: string; createdAt?: number; lock?: unknown }>(
        "financialYears",
        societyId,
        ownerId,
      );
      const userYears: FinancialYear[] = records.map((y) => ({
        id: y.id,
        year: y.year || "",
        createdAt: y.createdAt || Date.now(),
        locked: !!y.lock,
      }));
      userYears.sort((a, b) => b.year.localeCompare(a.year));
      setYears(userYears);
    } catch (error) {
      console.error("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleAddYear = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !societyId) return;

    setSubmitting(true);
    setAddError("");
    try {
      const id = newKey("financialYears");
      const owner = ownerId || user.uid;
      // It starts with what the year before closed with, when that year is here.
      const carried = yearBefore
        ? carriedFromRecords(await loadYearRecords(societyId, yearBefore.id, owner), year)
        : null;
      const opening = carried ? openingFields(carried, () => newKey(`financialYears/${id}/openingBalances`)) : {};
      const filled = Object.keys(opening).length > 0;
      const record = {
        year,
        societyId,
        userId: owner,
        createdAt: Date.now(),
        ...opening,
        ...(filled ? { openingFrom: yearBefore?.id } : {}),
      };
      await saveChanges(
        { [`financialYears/${id}`]: record },
        {
          societyId,
          yearId: id,
          action: "create",
          entity: "year",
          entityId: id,
          summary: `Added financial year ${year}${filled ? `, starting with the closing balances of FY ${yearBefore?.year}` : ""}`,
          after: record,
        },
      );

      setYear("");
      setIsModalOpen(false);
      // To see what was filled in.
      router.push(`/society/${societyId}/year/${id}${filled ? "/last-year" : ""}`);
    } catch (error) {
      console.error("Error adding year:", error);
      setAddError(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const readYear = async (id: string) => {
    const snap = await get(ref(db, `financialYears/${id}`));
    if (!snap.exists()) throw new Error("This year is no longer there. Please reload the page.");
    return snap.val() as Record<string, unknown>;
  };

  const confirmDelete = async (id: string, yearStr: string) => {
    if (!ownerId) return;
    setDeleteError("");
    setTypedYear("");
    setContents(null);
    setYearToDelete({ id, year: yearStr });
    setIsDeleteConfirmOpen(true);
    try {
      const [record, entries] = await Promise.all([readYear(id), loadYearTransactions<EntryLike>([id], ownerId)]);
      setContents({ yearId: id, lines: yearContents(record, entries), entries: entries.length });
    } catch (error) {
      console.error("Error reading the year to delete:", error);
      setDeleteError("Couldn't read what is in this year, so it can't be deleted now. Please try again.");
    }
  };

  const handleConfirmDelete = async () => {
    if (!user || !yearToDelete || !toDelete) return;
    if (toDelete.entries > 0 && !namesYear(typedYear, yearToDelete.year)) {
      setDeleteError(`Type ${yearToDelete.year} in the box to delete this year.`);
      return;
    }
    setDeleting(true);
    setDeleteError("");
    try {
      // Its statement links and member-portal copies go with it.
      const [record, copies] = await Promise.all([
        readYear(yearToDelete.id),
        removePublicCopies({ kind: "year", societyId, yearId: yearToDelete.id }),
      ]);
      await saveChanges(
        { [`financialYears/${yearToDelete.id}`]: null, ...copies },
        {
          societyId,
          yearId: yearToDelete.id,
          action: "delete",
          entity: "year",
          entityId: yearToDelete.id,
          summary: `Deleted financial year ${yearToDelete.year}${toDelete.lines.length ? `. It had: ${toDelete.lines.join("; ")}` : ""}`,
          // Everything the year had, so that it can be put back (Activity).
          before: record,
          keepWhole: true,
        },
      );
      closeDelete();
      fetchSocietyAndYears();
    } catch (error) {
      console.error("Error deleting year:", error);
      setDeleteError(saveErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  };

  const openAddYear = () => {
    setYear(nextFinancialYearLabel(years.map((y) => y.year)));
    setAddError("");
    setIsModalOpen(true);
  };

  const closeAddYear = () => {
    setIsModalOpen(false);
    setYear("");
    setAddError("");
  };

  const closeDelete = () => {
    setIsDeleteConfirmOpen(false);
    setYearToDelete(null);
    setContents(null);
    setTypedYear("");
    setDeleteError("");
  };

  const toDelete = contents && contents.yearId === yearToDelete?.id ? contents : null;
  const yearLabels = useMemo(() => years.map((y) => y.year), [years]);
  const yearChoices = useMemo(() => financialYearChoices(yearLabels), [yearLabels]);
  const yearBefore = year ? findPreviousYear(years, { id: "", year }) : undefined;
  const chosenStart = getFinancialYearStart(year)?.getFullYear() || 0;
  const yearAfter = years.find((y) => getFinancialYearStart(y.year)?.getFullYear() === chosenStart + 1);

  const quickLinks: Array<{ path: string; label: string; icon: IconName }> = [
    { path: "/transactions", label: "Money in & out", icon: "transactions" },
    { path: "/bills", label: "Bills", icon: "receipt" },
    { path: "/ledger", label: "Member dues", icon: "ledger" },
    { path: "/reports", label: "Reports", icon: "chart" },
  ];

  return (
    <ProtectedRoute>
      <AppShell
        crumbs={[
          { label: "Societies", href: "/home" },
          { label: society?.name || "Society" },
        ]}
      >
        <div className="page">
          <PageHeader
            title={society?.name || "Society"}
            description={
              society?.address ||
              "Each financial year (April to March) keeps its own accounts."
            }
            actions={
              <>
                <Link href={`/society/${societyId}/activity`} className="btn btn-secondary">
                  <Icon name="clock" /> Activity
                </Link>
                {years.length > 0 && access.canManage && (
                  <button onClick={openAddYear} className="btn btn-primary">
                    <Icon name="plus" /> Add financial year
                  </button>
                )}
              </>
            }
          />

          {!loading && society && (
            <Link
              href={`/society/${societyId}/members`}
              className="card card-link mb-6 flex items-center gap-4 p-4 sm:p-5"
            >
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                <Icon name="users" className="h-6 w-6" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-lg font-bold text-slate-900">Members</span>
                <span className="block text-sm text-slate-500">
                  Flats and owners, their posts and phone numbers. The same list for every financial year.
                </span>
              </span>
              <span className="btn btn-secondary hidden shrink-0 sm:inline-flex">
                Open members <Icon name="arrowRight" />
              </span>
              <Icon name="chevronRight" className="h-5 w-5 shrink-0 text-slate-400 sm:hidden" />
            </Link>
          )}

          <h2 className="mb-3 text-base font-semibold text-slate-900">
            Financial years
          </h2>

          {!access.loading && !access.role ? (
            <Alert tone="warning" title="No access">
              {access.error || "This society hasn't been shared with you."}
            </Alert>
          ) : loading ? (
            <PageLoader />
          ) : years.length === 0 ? (
            <div className="card">
              <EmptyState
                icon="calendar"
                title="Add your first financial year"
                description="A financial year runs from 1 April to 31 March. All entries, members' dues and reports are kept per year."
                action={
                  access.canManage ? (
                    <button onClick={openAddYear} className="btn btn-primary">
                      <Icon name="plus" /> Add financial year
                    </button>
                  ) : undefined
                }
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {years.map((fy) => {
                const base = `/society/${societyId}/year/${fy.id}`;
                return (
                  <div
                    key={fy.id}
                    className="card card-link flex flex-col overflow-hidden"
                  >
                    <div className="flex items-start gap-3 p-5">
                      <Link
                        href={base}
                        className="flex min-w-0 flex-1 items-start gap-3"
                      >
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                          <Icon name="calendar" className="h-5 w-5" />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-lg font-bold text-slate-900">
                            FY {fy.year}
                          </span>
                          <span className="block text-xs text-slate-500">
                            Added {formatDate(fy.createdAt)}
                          </span>
                        </span>
                      </Link>
                      {fy.locked && (
                        <span className="badge badge-slate shrink-0" title="Locked after audit">
                          <Icon name="key" className="h-3 w-3" /> Locked
                        </span>
                      )}
                      {access.canManage && !fy.locked && (
                        <button
                          onClick={() => confirmDelete(fy.id, fy.year)}
                          className="btn btn-danger-ghost btn-icon btn-sm"
                          aria-label={`Delete FY ${fy.year}`}
                          title="Delete financial year"
                        >
                          <Icon name="trash" />
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-2 gap-1 border-t border-slate-100 p-2">
                      {quickLinks.map((q) => (
                        <Link
                          key={q.path}
                          href={`${base}${q.path}`}
                          className="btn btn-ghost btn-sm justify-start"
                        >
                          <Icon name={q.icon} className="h-4 w-4 text-slate-500" />
                          {q.label}
                        </Link>
                      ))}
                    </div>
                    <Link
                      href={base}
                      className="flex items-center justify-center gap-1 border-t border-slate-100 py-2.5 text-sm font-semibold text-blue-700 hover:bg-blue-50"
                    >
                      Open year <Icon name="arrowRight" />
                    </Link>
                  </div>
                );
              })}
            </div>
          )}

          <div className="mt-8">
            {!loading && society && (
              <section className="card mb-6 p-4 sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <h2 className="text-base font-semibold text-slate-900">Society details</h2>
                    <p className="mt-0.5 text-sm text-slate-500">
                      Printed on bills and receipts.
                    </p>
                  </div>
                  {access.canManage ? (
                    <button type="button" onClick={openDetails} className="btn btn-secondary btn-sm self-start">
                      <Icon name="edit" /> Edit details
                    </button>
                  ) : (
                    access.role && <span className="badge badge-blue self-start">{ROLE_LABELS[access.role]}</span>
                  )}
                </div>
                <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    ["Registration no.", society.registrationNo],
                    ["State", society.state],
                    ["Bank account", society.bankAccountNumber ? `${society.bankAccountNumber}${society.ifsc ? ` · ${society.ifsc}` : ""}` : ""],
                    ["UPI ID", society.upiId],
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-3 sm:block">
                      <dt className="text-slate-500">{label}</dt>
                      <dd className={`truncate font-medium ${value ? "text-slate-900" : "text-slate-400"}`}>
                        {value || "Not added"}
                      </dd>
                    </div>
                  ))}
                </dl>
                {(!hasPaymentDetails(society) || !society.registrationNo) && (
                  <div className="mt-4">
                    <Alert tone="info">
                      Add the registration number and bank or UPI details so members know where to pay.
                    </Alert>
                  </div>
                )}
              </section>
            )}
  
            {!loading && society && (
              <SharingCard
                societyId={societyId}
                societyName={society.name}
                society={access.society as never}
                role={access.role}
                onChanged={access.reload}
              />
            )}
          </div>
        </div>

        {/* Add financial year */}
        <Modal
          isOpen={isModalOpen}
          onClose={closeAddYear}
          title="Add financial year"
          description="A financial year runs from 1 April to 31 March."
        >
          <form onSubmit={handleAddYear} className="space-y-4">
            <Field
              label="Financial year"
              htmlFor="fy-label"
              required
            >
              <select
                id="fy-label"
                required
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className="input"
                disabled={submitting}
                autoFocus
              >
                {!year && <option value="">Choose…</option>}
                {yearChoices.map((c) => (
                  <option key={c.label} value={c.label} disabled={c.added}>
                    {c.label}
                    {c.added ? " – already added" : ""}
                  </option>
                ))}
              </select>
            </Field>
            {year && (
              <Alert tone="info" title={yearBefore ? `Filled in from FY ${yearBefore.year}` : undefined}>
                {yearBefore ? (
                  <>
                    Cash, bank, funds, assets after depreciation, unpaid bills and what each member owes are copied from the
                    end of FY {yearBefore.year}, and so are the depreciation rates. You can change any of them later.
                  </>
                ) : (
                  <>
                    FY {chosenStart - 1}-{chosenStart} isn&apos;t in the app, so nothing can be filled in from it. Enter its
                    printed balance sheet once, in “Last year&apos;s figures”.
                  </>
                )}
                {yearAfter &&
                  ` FY ${yearAfter.year} is already here; its opening figures stay as they are. When this year is entered in full, it should close with them.`}
              </Alert>
            )}
            {addError && <Alert tone="danger">{addError}</Alert>}
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={closeAddYear}
                disabled={submitting}
                className="btn btn-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !year}
                className="btn btn-primary"
              >
                {submitting ? (yearBefore ? "Filling in…" : "Adding…") : "Add and open"}
              </button>
            </div>
          </form>
        </Modal>

        {/* Society details */}
        <Modal
          isOpen={detailsOpen}
          onClose={() => !savingDetails && setDetailsOpen(false)}
          title="Society details"
          description="Shown on bills and receipts."
          size="lg"
        >
          <form onSubmit={saveDetails} className="space-y-6">
            {DETAIL_GROUPS.map((group) => (
              <fieldset key={group.title}>
                <legend className="mb-3 text-sm font-semibold text-slate-900">{group.title}</legend>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {group.fields.map((f) => (
                    <div key={f.key} className={f.wide ? "sm:col-span-2" : ""}>
                      <Field label={f.label} htmlFor={`society-${f.key}`} hint={f.hint} required={f.key === "name"}>
                        {f.key === "state" ? (
                          <select
                            id="society-state"
                            className="input"
                            value={details.state}
                            onChange={(e) => setDetails({ ...details, state: e.target.value })}
                          >
                            <option value="">Select state</option>
                            {INDIAN_STATES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        ) : f.key === "address" ? (
                          <textarea
                            id="society-address"
                            className="input min-h-20"
                            rows={2}
                            value={details.address}
                            onChange={(e) => setDetails({ ...details, address: e.target.value })}
                          />
                        ) : (
                          <input
                            id={`society-${f.key}`}
                            type="text"
                            className="input"
                            placeholder={f.placeholder}
                            value={details[f.key]}
                            onChange={(e) => setDetails({ ...details, [f.key]: e.target.value })}
                          />
                        )}
                      </Field>
                    </div>
                  ))}
                </div>
              </fieldset>
            ))}
            {detailsError && <Alert tone="danger">{detailsError}</Alert>}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={savingDetails}
                onClick={() => setDetailsOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={savingDetails}>
                {savingDetails ? "Saving…" : "Save details"}
              </button>
            </div>
          </form>
        </Modal>

        {/* Delete financial year */}
        <Modal
          isOpen={isDeleteConfirmOpen}
          onClose={closeDelete}
          title={`Delete FY ${yearToDelete?.year || ""}?`}
          unsaved={typedYear !== ""}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleConfirmDelete();
            }}
            className="space-y-4"
          >
            {!toDelete ? (
              !deleteError && <PageLoader label="Looking at what is in it…" />
            ) : toDelete.lines.length ? (
              <div className="text-sm text-slate-700">
                <p>This is taken out of the society&apos;s books:</p>
                <ul className="mt-2 list-disc space-y-1 pl-5">
                  {toDelete.lines.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-sm text-slate-700">Nothing has been entered in this year yet.</p>
            )}
            {toDelete && (
              <p className="text-sm text-slate-700">
                If it was a mistake, you can put the year back from <strong>Activity</strong>. The links and copies members were
                given stop working and have to be sent again.
              </p>
            )}
            {toDelete && toDelete.entries > 0 && (
              <Field label={`To delete it, type the year: ${yearToDelete?.year}`} htmlFor="delete-year" required>
                <input
                  id="delete-year"
                  className="input"
                  autoComplete="off"
                  value={typedYear}
                  onChange={(e) => setTypedYear(e.target.value)}
                />
              </Field>
            )}
            {deleteError && <Alert tone="danger">{deleteError}</Alert>}
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={closeDelete} disabled={deleting} className="btn btn-secondary">
                Cancel
              </button>
              <button type="submit" disabled={deleting || !toDelete} className="btn btn-danger">
                {deleting ? "Deleting…" : "Delete year"}
              </button>
            </div>
          </form>
        </Modal>
      </AppShell>
    </ProtectedRoute>
  );
}
