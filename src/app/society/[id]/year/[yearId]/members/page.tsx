"use client";

import { useState, useEffect, useMemo } from "react";
import { useRouter, useParams } from "next/navigation";
import { signOut } from "firebase/auth";
import { ref, get, push, set, update } from "firebase/database";
import { auth, db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { Modal } from "@/components/Modal";
import { DatePicker } from "@/components/DatePicker";
import { HeaderActions } from "@/components/HeaderActions";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import {
  type MemberDuesRecord,
  type TransferBalanceMode,
  buildYearStatements,
  firstChargeableMonth,
  isFormerMember,
  lastChargeableMonth,
  membershipLabel,
  monthYear,
  normaliseDemands,
  orderMembersByFlat,
} from "@/lib/memberDues";

interface Member {
  id: string;
  name: string;
  wing: string;
  flatNumber: string;
  contactNumber: string;
  createdAt: number;
  joinDate?: number | null;
  exitDate?: number | null;
  previousMemberId?: string | null;
  nextMemberId?: string | null;
  transferBalance?: TransferBalanceMode | null;
}

interface Society {
  name: string;
}

interface FinancialYearRecord {
  year?: string;
  demands?: Record<string, unknown>;
  maintenance?: unknown;
  memberDues?: Record<string, MemberDuesRecord>;
}

interface MemberRecord {
  name?: string;
  wing?: string;
  flatNumber?: string;
  contactNumber?: string;
  societyId?: string;
  userId?: string;
  createdAt?: number;
  joinDate?: number | null;
  exitDate?: number | null;
  previousMemberId?: string | null;
  nextMemberId?: string | null;
  transferBalance?: TransferBalanceMode | null;
}

interface TransactionRecord {
  societyId?: string;
  userId?: string;
  memberId?: string;
}

const emptyForm = {
  wing: "",
  flatNumber: "",
  name: "",
  contactNumber: "",
  joinDate: "",
  exitDate: "",
};

const emptyTransferForm = {
  transferDate: "",
  name: "",
  contactNumber: "",
  balanceMode: "settle" as TransferBalanceMode,
};

const dateOrEmpty = (value?: number | null) =>
  typeof value === "number" ? formatDate(value) : "";

export default function MembersPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const [society, setSociety] = useState<Society | null>(null);
  const [year, setYear] = useState<FinancialYearRecord | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [receiptCounts, setReceiptCounts] = useState<Record<
    string,
    number
  > | null>(null);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [memberToDelete, setMemberToDelete] = useState<Member | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [memberToEdit, setMemberToEdit] = useState<Member | null>(null);
  const [formData, setFormData] = useState(emptyForm);
  const [memberToTransfer, setMemberToTransfer] = useState<Member | null>(
    null,
  );
  const [transferForm, setTransferForm] = useState(emptyTransferForm);
  const [memberToUndo, setMemberToUndo] = useState<Member | null>(null);
  const { user } = useAuth();
  const router = useRouter();

  useEffect(() => {
    fetchData();
  }, [user, societyId, yearId]);

  const fetchData = async () => {
    if (!user || !societyId || !yearId) return;

    try {
      setLoading(true);

      // Fetch society
      const societyRef = ref(db, `societies/${societyId}`);
      const societySnapshot = await get(societyRef);
      if (societySnapshot.exists()) {
        setSociety(societySnapshot.val() as Society);
      }

      // Demands of this year (shown on each member card)
      try {
        const yearSnapshot = await get(ref(db, `financialYears/${yearId}`));
        setYear(
          yearSnapshot.exists()
            ? (yearSnapshot.val() as FinancialYearRecord)
            : null,
        );
      } catch (error) {
        console.error("Error fetching financial year:", error);
        setYear(null);
      }

      // Fetch members
      const membersRef = ref(db, "members");
      const membersSnapshot = await get(membersRef);
      const membersData: Member[] = [];
      if (membersSnapshot.exists()) {
        const allMembers = membersSnapshot.val() as Record<
          string,
          MemberRecord
        >;
        Object.entries(allMembers).forEach(([key, value]) => {
          if (value.societyId === societyId && value.userId === user.uid) {
            membersData.push({
              ...value,
              id: key,
              name: value.name || "",
              wing: value.wing || "",
              flatNumber: value.flatNumber || "",
              contactNumber: value.contactNumber || "",
              createdAt: value.createdAt || Date.now(),
            });
          }
        });
      }
      setMembers(orderMembersByFlat(membersData));

      // Count receipts per member (used to protect members with history)
      try {
        const transSnapshot = await get(ref(db, "transactions"));
        const counts: Record<string, number> = {};
        if (transSnapshot.exists()) {
          const allTransactions = transSnapshot.val() as Record<
            string,
            TransactionRecord
          >;
          Object.values(allTransactions).forEach((t) => {
            if (
              t.societyId === societyId &&
              t.userId === user.uid &&
              t.memberId
            ) {
              counts[t.memberId] = (counts[t.memberId] || 0) + 1;
            }
          });
        }
        setReceiptCounts(counts);
      } catch (error) {
        console.error("Error counting member receipts:", error);
        setReceiptCounts(null);
      }
    } catch (error) {
      console.error("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };

  const demands = useMemo(() => normaliseDemands(year), [year]);
  // Demand of the year per member (no payments needed for this).
  const yearDemand = useMemo(
    () =>
      buildYearStatements({
        members,
        yearLabel: year?.year,
        demands,
        transactions: [],
      }),
    [members, year, demands],
  );
  const demandsPath = `/society/${societyId}/year/${yearId}/demands`;

  const memberById = (id?: string | null) =>
    id ? members.find((m) => m.id === id) : undefined;

  const receiptCountFor = (member: Member): number | null =>
    receiptCounts ? receiptCounts[member.id] || 0 : null;

  const confirmDeleteMember = (member: Member) => {
    setMemberToDelete(member);
    setIsDeleteModalOpen(true);
  };

  const handleEditMember = (member: Member) => {
    setMemberToEdit(member);
    setFormData({
      wing: member.wing || "",
      flatNumber: member.flatNumber || "",
      name: member.name || "",
      contactNumber: member.contactNumber || "",
      joinDate: dateOrEmpty(member.joinDate),
      exitDate: dateOrEmpty(member.exitDate),
    });
    setIsEditModalOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!memberToDelete) return;
    setDeleting(true);
    try {
      // Remove the member and unlink the other side of a flat transfer so no
      // record points at a member that no longer exists.
      const updates: Record<string, unknown> = {
        [`members/${memberToDelete.id}`]: null,
      };
      const seller = memberById(memberToDelete.previousMemberId);
      if (seller && seller.nextMemberId === memberToDelete.id) {
        updates[`members/${seller.id}/nextMemberId`] = null;
      }
      const buyer = memberById(memberToDelete.nextMemberId);
      if (buyer && buyer.previousMemberId === memberToDelete.id) {
        updates[`members/${buyer.id}/previousMemberId`] = null;
        updates[`members/${buyer.id}/transferBalance`] = null;
      }
      await update(ref(db), updates);
      setIsDeleteModalOpen(false);
      setMemberToDelete(null);
      fetchData();
    } catch (error) {
      console.error("Error deleting member:", error);
      alert("Failed to delete member.");
    } finally {
      setDeleting(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !societyId) return;

    const joinDate = formData.joinDate ? parseDDMMYYYY(formData.joinDate) : null;
    if (formData.joinDate && joinDate === null) {
      alert("Please enter a valid 'Member since' date (dd/mm/yyyy).");
      return;
    }

    setSubmitting(true);
    try {
      const membersRef = ref(db, "members");
      const newMemberRef = push(membersRef);

      await set(newMemberRef, {
        wing: formData.wing,
        flatNumber: formData.flatNumber,
        name: formData.name,
        contactNumber: formData.contactNumber,
        joinDate,
        societyId,
        userId: user.uid,
        createdAt: Date.now(),
      });

      setFormData(emptyForm);
      setIsModalOpen(false);
      fetchData();
    } catch (error) {
      console.error("Error adding member:", error);
    } finally {
      setSubmitting(false);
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

  const formatMemberLabel = (member: Member) => {
    const parts = [];
    if (member.wing) parts.push(member.wing);
    if (member.flatNumber) parts.push(member.flatNumber);
    return parts.length > 0 ? parts.join(" - ") : "";
  };

  const handleUpdateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !societyId || !memberToEdit) return;

    const joinDate = formData.joinDate ? parseDDMMYYYY(formData.joinDate) : null;
    const exitDate = formData.exitDate ? parseDDMMYYYY(formData.exitDate) : null;
    if (formData.joinDate && joinDate === null) {
      alert("Please enter a valid 'Member since' date (dd/mm/yyyy).");
      return;
    }
    if (formData.exitDate && exitDate === null) {
      alert("Please enter a valid 'Left / transferred on' date (dd/mm/yyyy).");
      return;
    }
    if (joinDate !== null && exitDate !== null && exitDate <= joinDate) {
      alert("'Left / transferred on' must be after 'Member since'.");
      return;
    }

    const seller = memberById(memberToEdit.previousMemberId);
    const buyer = memberById(memberToEdit.nextMemberId);
    if (seller && joinDate === null) {
      alert(
        `This member bought the flat from ${seller.name}, so 'Member since' (the transfer date) is required. Use "Undo transfer" to remove the transfer.`,
      );
      return;
    }
    if (buyer && exitDate === null) {
      alert(
        `This flat was transferred to ${buyer.name}, so the transfer date is required. Use "Undo transfer" on ${buyer.name} to remove the transfer.`,
      );
      return;
    }
    if (seller && joinDate !== null && seller.joinDate && joinDate <= seller.joinDate) {
      alert(`The transfer date must be after ${seller.name} became a member.`);
      return;
    }
    if (buyer && exitDate !== null && buyer.exitDate && exitDate >= buyer.exitDate) {
      alert(`The transfer date must be before ${buyer.name} left.`);
      return;
    }

    setSubmitting(true);
    try {
      const { id: memberId, ...existing } = memberToEdit;
      const updates: Record<string, unknown> = {
        [`members/${memberId}`]: {
          ...existing,
          wing: formData.wing,
          flatNumber: formData.flatNumber,
          name: formData.name,
          contactNumber: formData.contactNumber,
          joinDate,
          exitDate,
          previousMemberId: memberToEdit.previousMemberId || null,
          nextMemberId: memberToEdit.nextMemberId || null,
          transferBalance: memberToEdit.transferBalance || null,
          societyId,
          userId: user.uid,
          createdAt: memberToEdit.createdAt,
        },
      };
      // Keep both sides of a flat transfer on the same date.
      if (seller) updates[`members/${seller.id}/exitDate`] = joinDate;
      if (buyer) updates[`members/${buyer.id}/joinDate`] = exitDate;
      await update(ref(db), updates);

      setIsEditModalOpen(false);
      setMemberToEdit(null);
      setFormData(emptyForm);
      fetchData();
    } catch (error) {
      console.error("Error updating member:", error);
      alert("Failed to update member.");
    } finally {
      setSubmitting(false);
    }
  };

  const openTransfer = (member: Member) => {
    setMemberToTransfer(member);
    setTransferForm(emptyTransferForm);
  };

  const transferDateValue = parseDDMMYYYY(transferForm.transferDate);

  const handleTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !societyId || !memberToTransfer) return;

    if (transferDateValue === null) {
      alert("Please enter a valid transfer date (dd/mm/yyyy).");
      return;
    }
    if (!transferForm.name.trim()) {
      alert("Please enter the new owner's name.");
      return;
    }
    if (
      memberToTransfer.joinDate &&
      transferDateValue <= memberToTransfer.joinDate
    ) {
      alert(
        `The transfer date must be after ${memberToTransfer.name} became a member (${formatDate(memberToTransfer.joinDate)}).`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const newMemberRef = push(ref(db, "members"));
      await update(ref(db), {
        [`members/${memberToTransfer.id}/exitDate`]: transferDateValue,
        [`members/${memberToTransfer.id}/nextMemberId`]: newMemberRef.key,
        [`members/${newMemberRef.key}`]: {
          wing: memberToTransfer.wing,
          flatNumber: memberToTransfer.flatNumber,
          name: transferForm.name.trim(),
          contactNumber: transferForm.contactNumber,
          joinDate: transferDateValue,
          previousMemberId: memberToTransfer.id,
          transferBalance: transferForm.balanceMode,
          societyId,
          userId: user.uid,
          createdAt: Date.now(),
        },
      });
      setMemberToTransfer(null);
      setTransferForm(emptyTransferForm);
      fetchData();
    } catch (error) {
      console.error("Error transferring flat:", error);
      alert("Failed to record the transfer.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndoTransfer = async () => {
    if (!memberToUndo) return;
    const seller = memberById(memberToUndo.previousMemberId);
    setSubmitting(true);
    try {
      const updates: Record<string, unknown> = {
        [`members/${memberToUndo.id}`]: null,
      };
      if (seller) {
        updates[`members/${seller.id}/exitDate`] = null;
        updates[`members/${seller.id}/nextMemberId`] = null;
      }
      await update(ref(db), updates);
      setMemberToUndo(null);
      fetchData();
    } catch (error) {
      console.error("Error undoing transfer:", error);
      alert("Failed to undo the transfer.");
    } finally {
      setSubmitting(false);
    }
  };

  const currentMembers = members.filter((m) => !isFormerMember(m));
  const formerMembers = members.filter((m) => isFormerMember(m));

  const renderMemberCard = (member: Member) => {
    const seller = memberById(member.previousMemberId);
    const buyer = memberById(member.nextMemberId);
    const period = membershipLabel(member);
    const former = isFormerMember(member);
    const receipts = receiptCountFor(member);
    const canUndo = !!seller && receipts === 0 && !member.nextMemberId;

    return (
      <div
        key={member.id}
        className={`surface-card p-4 hover:shadow-xl transition-shadow ${
          former ? "opacity-90" : ""
        }`}
      >
        <div className="flex items-start justify-between gap-2 mb-2">
          <h3 className="text-lg font-bold text-gray-900">{member.name}</h3>
          {former ? (
            <span className="shrink-0 rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-600">
              Former
            </span>
          ) : member.exitDate ? (
            <span className="shrink-0 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-700">
              Leaving
            </span>
          ) : null}
        </div>
        <div className="space-y-1.5">
          <p className="text-gray-600">
            <span className="font-semibold">Location:</span>{" "}
            {formatMemberLabel(member) || "-"}
          </p>
          <p className="text-gray-600">
            <span className="font-semibold">Contact:</span>
            {member.contactNumber}
          </p>
          {period && (
            <p className="text-gray-600">
              <span className="font-semibold">Membership:</span> {period}
            </p>
          )}
          {(() => {
            const statement = yearDemand.get(member.id);
            const charged = (statement?.charges || []).filter(
              (c) => c.demand > 0,
            );
            if (demands.length === 0 || (charged.length === 0 && former))
              return null;
            return (
              <p className="text-gray-600">
                <span className="font-semibold">
                  Demand{year?.year ? ` FY ${year.year}` : ""}:
                </span>{" "}
                {charged.length === 0 ? (
                  <span className="text-gray-500">none</span>
                ) : (
                  <>
                    ₹{(statement?.demandTotal || 0).toFixed(2)}
                    <span className="block text-xs text-gray-500">
                      {charged
                        .map((c) => `${c.name} ₹${c.demand.toFixed(2)}`)
                        .join(" · ")}
                    </span>
                  </>
                )}
              </p>
            );
          })()}
          {seller && member.joinDate && (
            <p className="text-sm text-blue-700">
              Bought from {seller.name} on {formatDate(member.joinDate)}
              {member.transferBalance === "carry"
                ? " (took over seller's balance)"
                : ""}
            </p>
          )}
          {member.exitDate && (
            <p className="text-sm text-amber-700">
              {buyer
                ? `Transferred to ${buyer.name} on ${formatDate(member.exitDate)}`
                : `Left on ${formatDate(member.exitDate)}`}
            </p>
          )}
          <p className="text-xs text-gray-500 pt-2">
            Added: {formatDate(member.createdAt)}
          </p>
          <div className="pt-3 flex flex-wrap gap-2">
            <button
              onClick={() => handleEditMember(member)}
              className="px-3 py-1.5 bg-blue-600 text-white rounded-md hover:bg-blue-700 text-sm"
            >
              Edit
            </button>
            {!member.exitDate && (
              <button
                onClick={() => openTransfer(member)}
                className="px-3 py-1.5 bg-violet-600 text-white rounded-md hover:bg-violet-700 text-sm"
              >
                Transfer Flat
              </button>
            )}
            {canUndo && (
              <button
                onClick={() => setMemberToUndo(member)}
                className="px-3 py-1.5 bg-amber-500 text-white rounded-md hover:bg-amber-600 text-sm"
              >
                Undo Transfer
              </button>
            )}
            <button
              onClick={() => confirmDeleteMember(member)}
              className="px-3 py-1.5 bg-red-600 text-white rounded-md hover:bg-red-700 text-sm"
            >
              Delete
            </button>
          </div>
        </div>
      </div>
    );
  };

  const deleteReceipts = memberToDelete ? receiptCountFor(memberToDelete) : 0;
  const transferPreview =
    memberToTransfer && transferDateValue !== null
      ? {
          sellerTill: monthYear(lastChargeableMonth(transferDateValue)),
          buyerFrom: monthYear(firstChargeableMonth(transferDateValue)),
        }
      : null;

  return (
    <ProtectedRoute>
      <div className="app-shell">
        {/* Header */}
        <header className="app-header sticky top-0 z-30">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
            <div className="flex justify-between items-start gap-3 flex-wrap">
              <div>
                <button
                  onClick={() =>
                    router.push(
                      `/society/${societyId}/year/${yearId}/transactions`,
                    )
                  }
                  className="text-blue-600 hover:text-blue-700 mb-2"
                >
                  ← Back
                </button>
                <h1 className="text-xl sm:text-2xl font-bold text-gray-900">
                  {society?.name}
                </h1>
                <p className="text-gray-600">Members Management</p>
              </div>
              <HeaderActions
                onLogout={handleLogout}
                actions={[
                  {
                    id: "demands",
                    label: "Demands",
                    onClick: () => router.push(demandsPath),
                    variant: "primary",
                  },
                ]}
              />
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <div className="flex flex-wrap justify-between items-center gap-4 mb-8">
            <h2 className="text-2xl sm:text-3xl font-bold text-gray-900">
              Society Members
            </h2>
            <button
              onClick={() => {
                setFormData(emptyForm);
                setIsModalOpen(true);
              }}
              className="btn-primary px-5 py-2.5 text-white transition-colors font-semibold text-sm"
            >
              + Add Member
            </button>
          </div>

          {loading ? (
            <div className="flex justify-center items-center h-64">
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600"></div>
            </div>
          ) : members.length === 0 ? (
            <div className="text-center py-12 surface-card">
              <p className="text-gray-500 text-lg mb-4">No members yet</p>
              <button
                onClick={() => setIsModalOpen(true)}
                className="btn-primary px-6 py-3 text-white transition-colors font-medium"
              >
                Add First Member
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {currentMembers.map(renderMemberCard)}
              </div>

              {formerMembers.length > 0 && (
                <section className="mt-10">
                  <h3 className="text-xl font-bold text-gray-900 mb-1">
                    Former Members
                  </h3>
                  <p className="text-sm text-gray-600 mb-4">
                    Owners who sold their flat. They stay here so their
                    payments and dues remain in the ledger for the months they
                    were members.
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {formerMembers.map(renderMemberCard)}
                  </div>
                </section>
              )}
            </>
          )}
        </main>

        {/* Add Member Modal */}
        <Modal
          isOpen={isModalOpen}
          onClose={() => setIsModalOpen(false)}
          title="Add New Member"
        >
          <form onSubmit={handleAddMember} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Wing *
              </label>
              <input
                type="text"
                required
                value={formData.wing}
                onChange={(e) =>
                  setFormData({ ...formData, wing: e.target.value })
                }
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                placeholder="e.g., A"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Flat Number *
              </label>
              <input
                type="text"
                required
                value={formData.flatNumber}
                onChange={(e) =>
                  setFormData({ ...formData, flatNumber: e.target.value })
                }
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                placeholder="e.g., A-101"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Member Name *
              </label>
              <input
                type="text"
                required
                value={formData.name}
                onChange={(e) =>
                  setFormData({ ...formData, name: e.target.value })
                }
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                placeholder="e.g., John Doe"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Contact Number *
              </label>
              <input
                type="tel"
                required
                value={formData.contactNumber}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    contactNumber: e.target.value,
                  })
                }
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                placeholder="e.g., +1 234 567 8900"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Member Since (optional)
              </label>
              <DatePicker
                value={formData.joinDate}
                onChange={(value) =>
                  setFormData({ ...formData, joinDate: value })
                }
                className="w-full"
              />
              <p className="text-xs text-gray-500 mt-1">
                Leave empty for existing members. Demands are charged from the
                first month starting on or after this date. If this person
                bought a flat from a current member, use &quot;Transfer
                Flat&quot; on the seller instead.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 pt-4">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 font-medium"
              >
                {submitting ? "Adding..." : "Add Member"}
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

        {/* Edit Member Modal */}
        <Modal
          isOpen={isEditModalOpen}
          onClose={() => {
            setIsEditModalOpen(false);
            setMemberToEdit(null);
          }}
          title="Edit Member"
        >
          <form onSubmit={handleUpdateMember} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Wing *
              </label>
              <input
                type="text"
                required
                value={formData.wing}
                onChange={(e) =>
                  setFormData({ ...formData, wing: e.target.value })
                }
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                placeholder="e.g., A"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Flat Number *
              </label>
              <input
                type="text"
                required
                value={formData.flatNumber}
                onChange={(e) =>
                  setFormData({ ...formData, flatNumber: e.target.value })
                }
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                placeholder="e.g., A-101"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Member Name *
              </label>
              <input
                type="text"
                required
                value={formData.name}
                onChange={(e) =>
                  setFormData({ ...formData, name: e.target.value })
                }
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                placeholder="e.g., John Doe"
              />
              <p className="text-xs text-amber-700 mt-1">
                Only correct spelling here. If the flat was sold, use
                &quot;Transfer Flat&quot; — renaming would move this
                member&apos;s past payments to the new owner.
              </p>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Contact Number *
              </label>
              <input
                type="tel"
                required
                value={formData.contactNumber}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    contactNumber: e.target.value,
                  })
                }
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                placeholder="e.g., +1 234 567 8900"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Member Since
                </label>
                <DatePicker
                  value={formData.joinDate}
                  onChange={(value) =>
                    setFormData({ ...formData, joinDate: value })
                  }
                  className="w-full"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Left / Transferred On
                </label>
                <DatePicker
                  value={formData.exitDate}
                  onChange={(value) =>
                    setFormData({ ...formData, exitDate: value })
                  }
                  className="w-full"
                />
              </div>
            </div>
            {(memberToEdit?.previousMemberId ||
              memberToEdit?.nextMemberId) && (
              <p className="text-xs text-gray-600">
                This member is part of a flat transfer. Changing the transfer
                date here also updates it for the{" "}
                {memberToEdit?.previousMemberId ? "seller" : "buyer"}.
              </p>
            )}

            <div className="flex flex-col sm:flex-row gap-3 pt-4">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 font-medium"
              >
                {submitting ? "Saving..." : "Save Changes"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsEditModalOpen(false);
                  setMemberToEdit(null);
                }}
                className="flex-1 px-4 py-2 bg-gray-300 text-gray-700 rounded-md hover:bg-gray-400 font-medium"
              >
                Cancel
              </button>
            </div>
          </form>
        </Modal>

        {/* Transfer Flat Modal */}
        <Modal
          isOpen={!!memberToTransfer}
          onClose={() => setMemberToTransfer(null)}
          title={`Transfer Flat ${
            memberToTransfer ? formatMemberLabel(memberToTransfer) : ""
          }`}
        >
          <form onSubmit={handleTransfer} className="space-y-4">
            <p className="text-sm text-gray-700">
              <span className="font-semibold">{memberToTransfer?.name}</span>{" "}
              is selling this flat. They stay in the records as a former
              member with all their payments, and a new member is added for
              the same flat.
            </p>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                Transfer Date *
              </label>
              <DatePicker
                required
                value={transferForm.transferDate}
                onChange={(value) =>
                  setTransferForm({ ...transferForm, transferDate: value })
                }
                className="w-full"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                New Owner Name *
              </label>
              <input
                type="text"
                required
                value={transferForm.name}
                onChange={(e) =>
                  setTransferForm({ ...transferForm, name: e.target.value })
                }
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-blue-500 focus:border-blue-500"
                placeholder="e.g., Suresh P. Joshi"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">
                New Owner Contact Number
              </label>
              <input
                type="tel"
                value={transferForm.contactNumber}
                onChange={(e) =>
                  setTransferForm({
                    ...transferForm,
                    contactNumber: e.target.value,
                  })
                }
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-blue-500 focus:border-blue-500"
              />
            </div>

            <fieldset>
              <legend className="block text-sm font-medium text-gray-700 mb-2">
                Seller&apos;s balance on the transfer date
              </legend>
              <div className="space-y-2">
                <label className="flex items-start gap-2 text-sm text-gray-700">
                  <input
                    type="radio"
                    name="balanceMode"
                    className="mt-1"
                    checked={transferForm.balanceMode === "settle"}
                    onChange={() =>
                      setTransferForm({
                        ...transferForm,
                        balanceMode: "settle",
                      })
                    }
                  />
                  <span>
                    <span className="font-semibold">
                      Settle with the seller
                    </span>{" "}
                    (usual) — any dues are collected from, and any advance is
                    refunded to, {memberToTransfer?.name || "the seller"}.
                  </span>
                </label>
                <label className="flex items-start gap-2 text-sm text-gray-700">
                  <input
                    type="radio"
                    name="balanceMode"
                    className="mt-1"
                    checked={transferForm.balanceMode === "carry"}
                    onChange={() =>
                      setTransferForm({
                        ...transferForm,
                        balanceMode: "carry",
                      })
                    }
                  />
                  <span>
                    <span className="font-semibold">
                      Carry to the new owner
                    </span>{" "}
                    — the new owner takes over the seller&apos;s dues or
                    advance (only if the sale agreement says so).
                  </span>
                </label>
              </div>
            </fieldset>

            {transferPreview && (
              <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
                Monthly demands up to{" "}
                <span className="font-semibold">
                  {transferPreview.sellerTill}
                </span>{" "}
                is charged to {memberToTransfer?.name}; from{" "}
                <span className="font-semibold">
                  {transferPreview.buyerFrom}
                </span>{" "}
                to {transferForm.name.trim() || "the new owner"}, at the same
                amounts unless you change them in Demands. One-time demands go
                to whoever owns the flat on their date.
              </div>
            )}
            <p className="text-xs text-gray-500">
              Record any transfer premium separately as income with the
              &quot;Transfer Fee&quot; head.
            </p>

            <div className="flex flex-col sm:flex-row gap-3 pt-2">
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 px-4 py-2 bg-violet-600 text-white rounded-md hover:bg-violet-700 disabled:opacity-50 font-medium"
              >
                {submitting ? "Saving..." : "Record Transfer"}
              </button>
              <button
                type="button"
                onClick={() => setMemberToTransfer(null)}
                className="flex-1 px-4 py-2 bg-gray-300 text-gray-700 rounded-md hover:bg-gray-400 font-medium"
              >
                Cancel
              </button>
            </div>
          </form>
        </Modal>

        {/* Undo Transfer Modal */}
        <Modal
          isOpen={!!memberToUndo}
          onClose={() => setMemberToUndo(null)}
          title="Undo Transfer"
        >
          <div className="space-y-4">
            <p>
              Remove <span className="font-semibold">{memberToUndo?.name}</span>{" "}
              and make{" "}
              <span className="font-semibold">
                {memberById(memberToUndo?.previousMemberId)?.name ||
                  "the seller"}
              </span>{" "}
              the current member of this flat again?
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                onClick={handleUndoTransfer}
                disabled={submitting}
                className="flex-1 px-4 py-2 bg-amber-500 text-white rounded-md hover:bg-amber-600 disabled:opacity-50 font-medium"
              >
                {submitting ? "Undoing..." : "Undo Transfer"}
              </button>
              <button
                onClick={() => setMemberToUndo(null)}
                className="flex-1 px-4 py-2 bg-gray-300 text-gray-700 rounded-md hover:bg-gray-400 font-medium"
              >
                Cancel
              </button>
            </div>
          </div>
        </Modal>

        {/* Delete Confirmation Modal */}
        <Modal
          isOpen={isDeleteModalOpen}
          onClose={() => {
            setIsDeleteModalOpen(false);
            setMemberToDelete(null);
          }}
          title="Delete Member"
        >
          <div className="space-y-4">
            <p>
              Are you sure you want to delete{" "}
              <span className="font-semibold">{memberToDelete?.name}</span>?
              This action cannot be undone.
            </p>
            {deleteReceipts !== 0 && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                {deleteReceipts === null
                  ? "This member may have receipts recorded."
                  : `This member has ${deleteReceipts} receipt${
                      deleteReceipts === 1 ? "" : "s"
                    } recorded.`}{" "}
                Deleting removes them from member ledgers and dues. If the flat
                was sold, cancel and use &quot;Transfer Flat&quot; instead.
              </p>
            )}
            <div className="flex flex-col sm:flex-row gap-3">
              <button
                onClick={handleDeleteConfirm}
                disabled={deleting}
                className="flex-1 px-4 py-2 bg-red-600 text-white rounded-md hover:bg-red-700 disabled:opacity-50 font-medium"
              >
                {deleting ? "Deleting..." : "Delete"}
              </button>
              <button
                onClick={() => {
                  setIsDeleteModalOpen(false);
                  setMemberToDelete(null);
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
