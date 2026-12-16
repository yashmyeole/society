"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter, useParams } from "next/navigation";
import { ref, get, push, set, remove } from "firebase/database";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { Modal } from "@/components/Modal";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AppShell } from "@/components/AppShell";
import { Icon, type IconName } from "@/components/Icon";
import { Alert, EmptyState, Field, PageHeader, PageLoader } from "@/components/ui";
import { formatDate } from "@/lib/dateFormat";
import { nextFinancialYearLabel } from "@/lib/format";

interface FinancialYear {
  id: string;
  year: string;
  createdAt: number;
}

interface Society {
  id: string;
  name: string;
  address: string;
}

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
          ...societySnapshot.val(),
        } as Society);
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
