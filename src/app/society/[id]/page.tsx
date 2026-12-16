"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter, useParams } from "next/navigation";
import { ref, get, push, set, remove, update } from "firebase/database";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { Modal } from "@/components/Modal";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AppShell } from "@/components/AppShell";
import { Icon, type IconName } from "@/components/Icon";
import { Alert, EmptyState, Field, PageHeader, PageLoader } from "@/components/ui";
import { formatDate } from "@/lib/dateFormat";
import { nextFinancialYearLabel } from "@/lib/format";
import {
  type SocietyProfile,
  INDIAN_STATES,
  SOCIETY_PROFILE_FIELDS,
  hasPaymentDetails,
  normaliseSociety,
} from "@/lib/society";

interface FinancialYear {
  id: string;
  year: string;
  createdAt: number;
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
    ],
  },
  {
    title: "Bank and UPI – printed on bills",
    fields: [
      { key: "bankAccountName", label: "Account name", placeholder: "As in the bank" },
      { key: "bankAccountNumber", label: "Account number" },
      { key: "ifsc", label: "IFSC" },
      { key: "bankName", label: "Bank and branch" },
      { key: "upiId", label: "UPI ID", placeholder: "e.g. society@okbank" },
      { key: "signatory", label: "Signed by", placeholder: "e.g. Hon. Treasurer" },
    ],
  },
];

interface FinancialYearRecord {
  year: string;
  societyId: string;
  userId: string;
  createdAt?: number;
}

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
    setSavingDetails(true);
    setDetailsError("");
    try {
      const values: Record<string, string> = {};
      SOCIETY_PROFILE_FIELDS.forEach((key) => (values[key] = clean[key]));
      await update(ref(db, `societies/${societyId}`), values);
      setSociety((prev) => (prev ? { ...prev, ...clean } : prev));
      setDetailsOpen(false);
    } catch (error) {
      console.error("Error saving society details:", error);
      setDetailsError("Couldn't save the details. Please try again.");
    } finally {
      setSavingDetails(false);
    }
  };

  useEffect(() => {
    fetchSocietyAndYears();
  }, [user, societyId]);

  const fetchSocietyAndYears = async () => {
    if (!user || !societyId) return;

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
      const yearsRef = ref(db, "financialYears");
      const yearsSnapshot = await get(yearsRef);
      if (yearsSnapshot.exists()) {
        const allYears = yearsSnapshot.val();
        const userYears: FinancialYear[] = [];

        Object.entries(allYears).forEach(([key, value]) => {
          const yearValue = value as FinancialYearRecord;
          if (
            yearValue.societyId === societyId &&
            yearValue.userId === user.uid
          ) {
            userYears.push({
              id: key,
              year: yearValue.year,
              createdAt: yearValue.createdAt || Date.now(),
            });
          }
        });

        userYears.sort((a, b) => b.year.localeCompare(a.year));
        setYears(userYears);
      } else {
        setYears([]);
      }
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
      const yearsRef = ref(db, "financialYears");
      const newYearRef = push(yearsRef);

      await set(newYearRef, {
        year,
        societyId,
        userId: user.uid,
        createdAt: Date.now(),
      });

      setYear("");
      setIsModalOpen(false);
      if (newYearRef.key) {
        router.push(`/society/${societyId}/year/${newYearRef.key}`);
      } else {
        fetchSocietyAndYears();
      }
    } catch (error) {
      console.error("Error adding year:", error);
      setAddError("Couldn't add the financial year. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDelete = (id: string, yearStr: string) => {
    setDeleteError("");
    setYearToDelete({ id, year: yearStr });
    setIsDeleteConfirmOpen(true);
  };

  const handleConfirmDelete = async () => {
    if (!user || !yearToDelete) return;
    setDeleting(true);
    try {
      const yearRef = ref(db, `financialYears/${yearToDelete.id}`);
      await remove(yearRef);
      setIsDeleteConfirmOpen(false);
      setYearToDelete(null);
      fetchSocietyAndYears();
    } catch (error) {
      console.error("Error deleting year:", error);
      setDeleteError("Couldn't delete the financial year. Please try again.");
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
    setDeleteError("");
  };

  const duplicateYear = years.some(
    (y) => y.year.trim().toLowerCase() === year.trim().toLowerCase(),
  );

  const quickLinks: Array<{ path: string; label: string; icon: IconName }> = [
    { path: "/transactions", label: "Transactions", icon: "transactions" },
    { path: "/cashbook", label: "Cashbook", icon: "book" },
    { path: "/ledger", label: "Ledger", icon: "ledger" },
    { path: "/members", label: "Members", icon: "users" },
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
              years.length > 0 && (
                <button onClick={openAddYear} className="btn btn-primary">
                  <Icon name="plus" /> Add financial year
                </button>
              )
            }
          />

          {!loading && society && (
            <section className="card mb-6 p-4 sm:p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900">Society details</h2>
                  <p className="mt-0.5 text-sm text-slate-500">
                    Printed on bills and receipts.
                  </p>
                </div>
                <button type="button" onClick={openDetails} className="btn btn-secondary btn-sm self-start">
                  <Icon name="edit" /> Edit details
                </button>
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

          <h2 className="mb-3 text-base font-semibold text-slate-900">
            Financial years
          </h2>

          {loading ? (
            <PageLoader />
          ) : years.length === 0 ? (
            <div className="card">
              <EmptyState
                icon="calendar"
                title="Add your first financial year"
                description="A financial year runs from 1 April to 31 March. All entries, members' dues and reports are kept per year."
                action={
                  <button onClick={openAddYear} className="btn btn-primary">
                    <Icon name="plus" /> Add financial year
                  </button>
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
                      <button
                        onClick={() => confirmDelete(fy.id, fy.year)}
                        className="btn btn-danger-ghost btn-icon btn-sm"
                        aria-label={`Delete FY ${fy.year}`}
                        title="Delete financial year"
                      >
                        <Icon name="trash" />
                      </button>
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
              hint="Write it as start year–end year, e.g. 2025-2026."
            >
              <input
                id="fy-label"
                type="text"
                required
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className="input"
                placeholder="e.g. 2025-2026"
                disabled={submitting}
                autoFocus
              />
            </Field>
            {duplicateYear && (
              <Alert tone="warning">
                FY {year.trim()} already exists for this society.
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
                disabled={submitting || !year.trim()}
                className="btn btn-primary"
              >
                {submitting ? "Adding…" : "Add and open"}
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
          title="Delete financial year?"
        >
          <div className="space-y-4">
            <p className="text-sm text-slate-700">
              <span className="font-semibold">FY {yearToDelete?.year}</span>{" "}
              and its settings (opening balances, demands) will be removed.
              This can&apos;t be undone.
            </p>
            {deleteError && <Alert tone="danger">{deleteError}</Alert>}
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button
                onClick={closeDelete}
                disabled={deleting}
                className="btn btn-secondary"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="btn btn-danger"
              >
                {deleting ? "Deleting…" : "Delete year"}
              </button>
            </div>
          </div>
        </Modal>
      </AppShell>
    </ProtectedRoute>
  );
}
