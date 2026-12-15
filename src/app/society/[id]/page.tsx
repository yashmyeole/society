"use client";

import { useState, useEffect } from "react";
import { useRouter, useParams } from "next/navigation";
import { signOut } from "firebase/auth";
import { ref, get, push, set, remove } from "firebase/database";
import { auth, db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { Modal } from "@/components/Modal";
import { HeaderActions } from "@/components/HeaderActions";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { formatDate } from "@/lib/dateFormat";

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
      fetchSocietyAndYears();
    } catch (error) {
      console.error("Error adding year:", error);
    } finally {
      setSubmitting(false);
    }
  };

  const confirmDelete = (id: string, yearStr: string) => {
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
    } finally {
      setDeleting(false);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      router.push("/login");
    } catch (error) {
      console.error("Error logging out:", error);
    }
  };

  return (
    <ProtectedRoute>
      <div className="app-shell">
        {/* Header */}
        <header className="app-header sticky top-0 z-30">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex justify-between items-center gap-3 flex-wrap">
            <div>
              <button
                onClick={() => router.push("/home")}
                className="text-blue-600 hover:text-blue-700 mb-2"
              >
                ← Back to Home
              </button>
              <h1 className="text-xl sm:text-2xl font-bold text-gray-900">
                {society?.name}
              </h1>
              <p className="text-gray-600 wrap-break-word">
                {society?.address}
              </p>
            </div>
            <HeaderActions onLogout={handleLogout} />
          </div>
        </header>

        {/* Main Content */}
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <div className="flex flex-wrap justify-between items-center gap-4 mb-8">
            <h2 className="text-2xl sm:text-3xl font-bold text-gray-900">
              Financial Years
            </h2>
            <button
              onClick={() => setIsModalOpen(true)}
              className="btn-primary px-5 py-2.5 text-white transition-colors text-sm"
            >
              + Add Report
            </button>
          </div>

          {loading ? (
            <div className="flex justify-center items-center h-64">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
            </div>
          ) : years.length === 0 ? (
            <div className="text-center py-12 surface-card">
              <p className="text-gray-500 text-lg">
                No financial years yet. Add your first report!
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {years.map((fy) => (
                <div
                  key={fy.id}
                  className="relative surface-card overflow-hidden hover:shadow-xl transition-shadow"
                >
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      confirmDelete(fy.id, fy.year);
                    }}
                    aria-label={`Delete ${fy.year}`}
                    className="absolute top-3 right-3 p-2 rounded-full bg-red-50 border border-red-200 text-red-700 hover:bg-red-100"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      fill="none"
                      viewBox="0 0 24 24"
                      strokeWidth={2}
                      stroke="currentColor"
                      className="w-4 h-4"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.164M7 9h10M5 6h14M6 6l1 14a2 2 0 002 2h6a2 2 0 002-2l1-14"
                      />
                    </svg>
                  </button>

                  <div
                    onClick={() =>
                      router.push(
                        `/society/${societyId}/year/${fy.id}/transactions`,
                      )
                    }
                    className="p-6 cursor-pointer"
                  >
                    <h3 className="text-xl font-bold text-gray-900 mb-2">
                      FY {fy.year}
                    </h3>
                    <p className="text-gray-600 text-sm">
                      Created: {formatDate(fy.createdAt)}
                    </p>
                  </div>

                  <div className="px-6 py-3 bg-slate-50/60 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <button
                      onClick={() =>
                        router.push(
                          `/society/${societyId}/year/${fy.id}/transactions`,
                        )
                      }
                      className="flex-1 px-3 py-2 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 text-sm transition-colors font-semibold hover:bg-blue-100"
                    >
                      Transactions
                    </button>
                    <button
                      onClick={() =>
                        router.push(
                          `/society/${societyId}/year/${fy.id}/cashbook`,
                        )
                      }
                      className="flex-1 px-3 py-2 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 text-sm transition-colors font-semibold hover:bg-emerald-100"
                    >
                      Cashbook
                    </button>
                    <button
                      onClick={() =>
                        router.push(
                          `/society/${societyId}/year/${fy.id}/ledger`,
                        )
                      }
                      className="flex-1 px-3 py-2 rounded-lg border border-violet-200 bg-violet-50 text-violet-700 text-sm transition-colors font-semibold hover:bg-violet-100"
                    >
                      Ledger
                    </button>
                    <button
                      onClick={() =>
                        router.push(
                          `/society/${societyId}/year/${fy.id}/demands`,
                        )
                      }
                      className="flex-1 px-3 py-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-700 text-sm transition-colors font-semibold hover:bg-amber-100"
                    >
                      Demands
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </main>

        {/* Add Financial Year Modal */}
        <Modal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          title="Add Financial Year Report"
        >
          <form onSubmit={handleAddYear} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Financial Year (e.g., 2024-2025) *
              </label>
              <input
                type="text"
                required
                value={year}
                onChange={(e) => setYear(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                placeholder="e.g., 2024-2025"
              />
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-4">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 font-medium"
              >
                {submitting ? "Creating..." : "Create Report"}
              </button>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="flex-1 px-4 py-2 bg-gray-300 text-gray-700 rounded-md hover:bg-gray-400 font-medium"
              >
                Cancel
              </button>
            </div>
          </form>
        </Modal>

        {/* Delete Confirmation Modal */}
        <Modal
          isOpen={isDeleteConfirmOpen}
          onClose={() => {
            setIsDeleteConfirmOpen(false);
            setYearToDelete(null);
          }}
          title="Confirm Delete"
        >
          <div className="space-y-4">
            <p>
              Are you sure you want to delete the financial year report{" "}
              <strong>{yearToDelete?.year}</strong>? This action cannot be
              undone.
            </p>

            <div className="flex flex-col sm:flex-row gap-3 pt-4">
              <button
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="flex-1 px-4 py-2 bg-red-600 text-white rounded-md hover:bg-red-700 disabled:opacity-50 font-medium"
              >
                {deleting ? "Deleting..." : "Delete"}
              </button>
              <button
                onClick={() => {
                  setIsDeleteConfirmOpen(false);
                  setYearToDelete(null);
                }}
                className="flex-1 px-4 py-2 bg-gray-300 text-gray-700 rounded-md hover:bg-gray-400 font-medium"
              >
                Cancel
              </button>
            </div>
          </div>
        </Modal>
      </div>
    </ProtectedRoute>
  );
}
