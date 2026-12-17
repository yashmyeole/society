"use client";

import { useState, useEffect, useMemo, type ReactNode } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ref, get } from "firebase/database";
import { db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { loadSocietyRecords, loadYearTransactions } from "@/lib/access";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { removeCopiesForOldEmail, removePublicCopies } from "@/lib/publicCopies";
import { Modal } from "@/components/Modal";
import { DatePicker } from "@/components/DatePicker";
import { Icon } from "@/components/Icon";
import {
  Alert,
  Badge,
  EmptyState,
  Field,
  PageHeader,
  PageLoader,
  Section,
} from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { isEmail } from "@/lib/send";
import {
  POSTS,
  POST_LABELS,
  type StoredInvite,
  accessChanges,
  accessUpdates,
  describeChange,
  isPost,
} from "@/lib/posts";
import { type AccountInviteMark, InviteButton } from "@/components/InviteButton";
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
  email?: string;
  post?: string | null;
  createdAt: number;
  joinDate?: number | null;
  exitDate?: number | null;
  previousMemberId?: string | null;
  nextMemberId?: string | null;
  transferBalance?: TransferBalanceMode | null;
}

interface Society {
  name: string;
  invites?: Record<string, StoredInvite>;
  portal?: Record<string, { accountInvite?: AccountInviteMark }>;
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
  email?: string;
  post?: string | null;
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
  email: "",
  post: "",
  joinDate: "",
  exitDate: "",
};

const emptyTransferForm = {
  transferDate: "",
  name: "",
  contactNumber: "",
  email: "",
  balanceMode: "settle" as TransferBalanceMode,
};

const dateOrEmpty = (value?: number | null) =>
  typeof value === "number" ? formatDate(value) : "";

/** Hide placeholders like "0" that were saved when no number was known. */
const hasContact = (value?: string) => Boolean(value && /[1-9]/.test(value));

export default function MembersPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  // The society name now shows in the breadcrumbs of the year layout.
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
  const [search, setSearch] = useState("");
  const [showFormer, setShowFormer] = useState(false);
  const { user } = useAuth();
  const { ownerId, canEditSociety: canEdit, canManage, societyName } = useYearAccess();
  const [now] = useState(() => Date.now());
  const [accessBusy, setAccessBusy] = useState(false);

  useEffect(() => {
    fetchData();
  }, [ownerId, societyId, yearId]);

  const fetchData = async () => {
    if (!ownerId || !societyId || !yearId) return;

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
      const memberRecords = await loadSocietyRecords<MemberRecord>("members", societyId, ownerId);
      const membersData: Member[] = memberRecords.map((value) => ({
        ...value,
        name: value.name || "",
        wing: value.wing || "",
        flatNumber: value.flatNumber || "",
        contactNumber: value.contactNumber || "",
        email: value.email || "",
        createdAt: value.createdAt || Date.now(),
      }));
      setMembers(orderMembersByFlat(membersData));

      // Count receipts per member in every year (protects members with history)
      try {
        const years = await loadSocietyRecords<{ year?: string }>("financialYears", societyId, ownerId);
        const entries = await loadYearTransactions<TransactionRecord>(
          years.map((y) => y.id),
          ownerId,
        );
        const counts: Record<string, number> = {};
        entries.forEach((t) => {
          if (t.memberId) counts[t.memberId] = (counts[t.memberId] || 0) + 1;
        });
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

  /**
   * The admin's saves give and take access by post, in the same save
   * (database rules: only the admin writes who can open the society).
   */
  const postAccessUpdates = (after: Member[]): Record<string, unknown> => {
    if (!canManage || !user) return {};
    const at = Date.now();
    return accessUpdates(societyId, societyName || society?.name || "", accessChanges(after, society?.invites, at), user, at);
  };

  /** Access that no longer matches the posts (e.g. an editor changed an e-mail, or a member left). */
  const pendingAccess = canManage && society ? accessChanges(members, society.invites, now) : [];

  const applyAccess = async () => {
    if (!user || !canManage) return;
    const at = Date.now();
    const changes = accessChanges(members, society?.invites, at);
    if (!changes.length) return;
    setAccessBusy(true);
    try {
      const updates = accessUpdates(societyId, societyName || society?.name || "", changes, user, at);
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "share",
        entity: "access",
        summary: `Access set from posts: ${changes.map(describeChange).join("; ")}`,
        after: updates,
      });
      fetchData();
    } catch (error) {
      alert(saveErrorMessage(error));
    } finally {
      setAccessBusy(false);
    }
  };

  const noteInvite = (memberId: string, updates: Record<string, unknown>) => {
    const mark = Object.values(updates)[0] as AccountInviteMark;
    setSociety((before) =>
      before
        ? {
            ...before,
            portal: { ...before.portal, [memberId]: { ...before.portal?.[memberId], accountInvite: mark } },
          }
        : before,
    );
  };

  const handleEditMember = (member: Member) => {
    setMemberToEdit(member);
    setFormData({
      wing: member.wing || "",
      flatNumber: member.flatNumber || "",
      name: member.name || "",
      contactNumber: member.contactNumber || "",
      email: member.email || "",
      post: isPost(member.post) ? member.post : "",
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
      // The member's statement links and member-portal copies go too.
      Object.assign(updates, await removePublicCopies({ kind: "member", societyId, memberId: memberToDelete.id }));
      // And the access their post gave (the admin's save).
      Object.assign(updates, postAccessUpdates(members.filter((m) => m.id !== memberToDelete.id)));
      const { id: _deletedId, ...deletedRecord } = memberToDelete;
      void _deletedId;
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "delete",
        entity: "member",
        entityId: memberToDelete.id,
        summary: `Deleted member ${memberToDelete.name} (${[memberToDelete.wing, memberToDelete.flatNumber].filter(Boolean).join("-")})`,
        before: deletedRecord,
      });
      setIsDeleteModalOpen(false);
      setMemberToDelete(null);
      fetchData();
    } catch (error) {
      console.error("Error deleting member:", error);
      alert(saveErrorMessage(error));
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
    if (formData.email.trim() && !isEmail(formData.email)) {
      alert("Please check the e-mail address, or leave it empty.");
      return;
    }

    setSubmitting(true);
    try {
      const id = newKey("members");
      const record = {
        wing: formData.wing,
        flatNumber: formData.flatNumber,
        name: formData.name,
        contactNumber: formData.contactNumber,
        email: formData.email.trim(),
        post: canManage && isPost(formData.post) ? formData.post : null,
        joinDate,
        societyId,
        userId: ownerId || user.uid,
        createdAt: Date.now(),
      };
      await saveChanges(
        { [`members/${id}`]: record, ...postAccessUpdates([...members, { ...record, id }]) },
        {
          societyId,
          yearId,
          action: "create",
          entity: "member",
          entityId: id,
          summary: `Added member ${record.name} (${[record.wing, record.flatNumber].filter(Boolean).join("-")})`,
          after: record,
        },
      );

      setFormData(emptyForm);
      setIsModalOpen(false);
      fetchData();
    } catch (error) {
      console.error("Error adding member:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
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
    if (formData.email.trim() && !isEmail(formData.email)) {
      alert("Please check the e-mail address, or leave it empty.");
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
          email: formData.email.trim(),
          // Only the admin gives posts (they decide who can open the books).
          post: canManage ? (isPost(formData.post) ? formData.post : null) : memberToEdit.post || null,
          joinDate,
          exitDate,
          previousMemberId: memberToEdit.previousMemberId || null,
          nextMemberId: memberToEdit.nextMemberId || null,
          transferBalance: memberToEdit.transferBalance || null,
          societyId,
          userId: ownerId || user.uid,
          createdAt: memberToEdit.createdAt,
        },
      };
      // Keep both sides of a flat transfer on the same date.
      if (seller) updates[`members/${seller.id}/exitDate`] = joinDate;
      if (buyer) updates[`members/${buyer.id}/joinDate`] = exitDate;
      // A changed e-mail no longer sees the member's statements in the member portal.
      if ((memberToEdit.email || "") !== formData.email.trim()) {
        Object.assign(updates, await removeCopiesForOldEmail(societyId, memberId, formData.email.trim()));
      }
      // The post (or the e-mail it is for) may change who can open the books.
      Object.assign(
        updates,
        postAccessUpdates(
          members.map((m) =>
            m.id === memberId ? { ...(updates[`members/${memberId}`] as Member), id: memberId } : m,
          ),
        ),
      );
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "update",
        entity: "member",
        entityId: memberId,
        summary: `Changed member ${formData.name} (${[formData.wing, formData.flatNumber].filter(Boolean).join("-")})`,
        before: existing,
        after: updates[`members/${memberId}`],
      });

      setIsEditModalOpen(false);
      setMemberToEdit(null);
      setFormData(emptyForm);
      fetchData();
    } catch (error) {
      console.error("Error updating member:", error);
      alert(saveErrorMessage(error));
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
    if (transferForm.email.trim() && !isEmail(transferForm.email)) {
      alert("Please check the new owner's e-mail address, or leave it empty.");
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
      const buyerId = newKey("members");
      const buyerRecord = {
        wing: memberToTransfer.wing,
        flatNumber: memberToTransfer.flatNumber,
        name: transferForm.name.trim(),
        contactNumber: transferForm.contactNumber,
        email: transferForm.email.trim(),
        joinDate: transferDateValue,
        previousMemberId: memberToTransfer.id,
        transferBalance: transferForm.balanceMode,
        societyId,
        userId: ownerId || user.uid,
        createdAt: Date.now(),
      };
      await saveChanges(
        {
          [`members/${memberToTransfer.id}/exitDate`]: transferDateValue,
          [`members/${memberToTransfer.id}/nextMemberId`]: buyerId,
          [`members/${buyerId}`]: buyerRecord,
          // An office bearer who sold the flat loses the access the post gave
          // (from the transfer date; a later date is caught on Members then).
          ...postAccessUpdates([
            ...members.map((m) => (m.id === memberToTransfer.id ? { ...m, exitDate: transferDateValue } : m)),
            { ...buyerRecord, id: buyerId },
          ]),
        },
        {
          societyId,
          yearId,
          action: "create",
          entity: "member",
          entityId: buyerId,
          summary: `Flat ${[memberToTransfer.wing, memberToTransfer.flatNumber].filter(Boolean).join("-")} transferred from ${memberToTransfer.name} to ${buyerRecord.name} on ${formatDate(transferDateValue)}`,
          after: buyerRecord,
        },
      );
      setMemberToTransfer(null);
      setTransferForm(emptyTransferForm);
      fetchData();
    } catch (error) {
      console.error("Error transferring flat:", error);
      alert(saveErrorMessage(error));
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
      // The seller is a member again: so is the access of their post.
      Object.assign(
        updates,
        postAccessUpdates(
          members
            .filter((m) => m.id !== memberToUndo.id)
            .map((m) => (seller && m.id === seller.id ? { ...m, exitDate: null } : m)),
        ),
      );
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "delete",
        entity: "member",
        entityId: memberToUndo.id,
        summary: `Undid the transfer of flat ${[memberToUndo.wing, memberToUndo.flatNumber].filter(Boolean).join("-")} to ${memberToUndo.name}`,
        before: { buyer: memberToUndo.name, seller: seller?.name || null },
      });
      setMemberToUndo(null);
      fetchData();
    } catch (error) {
      console.error("Error undoing transfer:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const currentMembers = members.filter((m) => !isFormerMember(m));
  const formerMembers = members.filter((m) => isFormerMember(m));

  // Search by wing / flat number / name ("A-101", "a 101" and "A101" all match).
  const normaliseSearch = (value: string) =>
    value.toLowerCase().replace(/[\s-]+/g, "");
  const query = normaliseSearch(search);
  const matchesSearch = (member: Member) =>
    !query ||
    normaliseSearch(
      `${member.wing}${member.flatNumber}|${member.name}`,
    ).includes(query);
  const shownCurrent = currentMembers.filter(matchesSearch);
  const shownFormer = formerMembers.filter(matchesSearch);
  const formerOpen = showFormer || query !== "";
  const showDemandColumn = demands.length > 0;

  const openAddMember = () => {
    setFormData(emptyForm);
    setIsModalOpen(true);
  };

  /** This year's demand for a member, or null when there is nothing to show. */
  const demandInfo = (member: Member) => {
    const statement = yearDemand.get(member.id);
    const charged = (statement?.charges || []).filter((c) => c.demand > 0);
    if (demands.length === 0 || (charged.length === 0 && isFormerMember(member)))
      return null;
    return { total: statement?.demandTotal || 0, charged };
  };

  const statusBadge = (member: Member) =>
    isFormerMember(member) ? (
      <Badge tone="slate">Former</Badge>
    ) : member.exitDate ? (
      <Badge tone="amber">Leaving</Badge>
    ) : null;

  const renderTransferNotes = (member: Member) => {
    const seller = memberById(member.previousMemberId);
    const buyer = memberById(member.nextMemberId);
    return (
      <>
        {seller && member.joinDate && (
          <p className="mt-1 text-xs text-slate-500">
            Bought from {seller.name} on {formatDate(member.joinDate)}
            {member.transferBalance === "carry"
              ? " (took over the seller's balance)"
              : ""}
          </p>
        )}
        {member.exitDate && (
          <p className="mt-1 text-xs text-slate-500">
            {buyer
              ? `Transferred to ${buyer.name} on ${formatDate(member.exitDate)}`
              : `Left on ${formatDate(member.exitDate)}`}
          </p>
        )}
      </>
    );
  };

  const renderActions = (member: Member) => {
    const seller = memberById(member.previousMemberId);
    const receipts = receiptCountFor(member);
    const canUndo = !!seller && receipts === 0 && !member.nextMemberId;
    if (!canEdit) return null;
    return (
      <>
        {canManage && member.email && isEmail(member.email) && !isFormerMember(member) && (
          <InviteButton
            societyId={societyId}
            yearId={yearId}
            memberId={member.id}
            memberLabel={[formatMemberLabel(member), member.name].filter(Boolean).join(" ")}
            email={member.email}
            mark={society?.portal?.[member.id]?.accountInvite}
            onSent={(updates) => noteInvite(member.id, updates)}
          />
        )}
        <button
          type="button"
          onClick={() => handleEditMember(member)}
          className="btn btn-secondary btn-sm"
        >
          <Icon name="edit" />
          Edit
        </button>
        {!member.exitDate && (
          <button
            type="button"
            onClick={() => openTransfer(member)}
            className="btn btn-secondary btn-sm"
          >
            <Icon name="swap" />
            Transfer flat
          </button>
        )}
        {canUndo && (
          <button
            type="button"
            onClick={() => setMemberToUndo(member)}
            className="btn btn-secondary btn-sm"
          >
            Undo transfer
          </button>
        )}
        <button
          type="button"
          onClick={() => confirmDeleteMember(member)}
          className="btn btn-danger-ghost btn-icon btn-sm ml-auto"
          aria-label={`Delete ${member.name}`}
          title="Delete member"
        >
          <Icon name="trash" />
        </button>
      </>
    );
  };

  /** Phones: one stacked card per member. */
  const renderCards = (list: Member[]) => (
    <ul className="divide-y divide-slate-100 md:hidden">
      {list.map((member) => {
        const period = membershipLabel(member);
        const info = demandInfo(member);
        return (
          <li key={member.id} className="p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Flat {formatMemberLabel(member) || "—"}
                </p>
                <p className="mt-0.5 font-semibold text-slate-900">
                  {member.name}
                  {isPost(member.post) && (
                    <span className="ml-2 align-middle">
                      <Badge tone="blue">{POST_LABELS[member.post]}</Badge>
                    </span>
                  )}
                </p>
                {hasContact(member.contactNumber) && (
                  <p className="text-sm text-slate-500">
                    {member.contactNumber}
                  </p>
                )}
                {member.email && <p className="break-all text-sm text-slate-500">{member.email}</p>}
              </div>
              {statusBadge(member)}
            </div>

            <dl className="mt-3 space-y-1 text-sm">
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Membership</dt>
                <dd className="text-right text-slate-700">
                  {period || "All months"}
                </dd>
              </div>
              {info && (
                <div className="flex justify-between gap-3">
                  <dt className="text-slate-500">Demand this year</dt>
                  <dd className="tabular text-right">
                    {info.charged.length === 0 ? (
                      <span className="text-slate-500">None</span>
                    ) : (
                      <span className="font-semibold text-slate-900">
                        {formatMoney(info.total)}
                      </span>
                    )}
                  </dd>
                </div>
              )}
            </dl>
            {info && info.charged.length > 0 && (
              <p className="mt-1 text-xs text-slate-500">
                {info.charged
                  .map((c) => `${c.name} ${formatMoney(c.demand)}`)
                  .join(" · ")}
              </p>
            )}
            {renderTransferNotes(member)}
            <p className="mt-1 text-xs text-slate-400">
              Added {formatDate(member.createdAt)}
            </p>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {renderActions(member)}
            </div>
          </li>
        );
      })}
    </ul>
  );

  /** Tablets and up: one table row per member. */
  const renderTable = (list: Member[]) => (
    <div className="hidden overflow-x-auto md:block">
      <table className="table">
        <thead>
          <tr>
            <th>Flat</th>
            <th>Member</th>
            <th>Membership</th>
            {showDemandColumn && <th className="num">Demand this year</th>}
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((member) => {
            const period = membershipLabel(member);
            const info = demandInfo(member);
            const badge = statusBadge(member);
            return (
              <tr key={member.id}>
                <td className="whitespace-nowrap font-semibold text-slate-900">
                  {formatMemberLabel(member) || "—"}
                </td>
                <td className="min-w-48">
                  <p className="font-semibold text-slate-900">
                    {member.name}
                    {isPost(member.post) && (
                      <span className="ml-2 align-middle">
                        <Badge tone="blue">{POST_LABELS[member.post]}</Badge>
                      </span>
                    )}
                  </p>
                  {hasContact(member.contactNumber) && (
                    <p className="text-xs text-slate-500">
                      {member.contactNumber}
                    </p>
                  )}
                  {member.email && <p className="break-all text-xs text-slate-500">{member.email}</p>}
                  {renderTransferNotes(member)}
                </td>
                <td>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="whitespace-nowrap text-slate-700">
                      {period || "All months"}
                    </span>
                    {badge}
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    Added {formatDate(member.createdAt)}
                  </p>
                </td>
                {showDemandColumn && (
                  <td className="num">
                    {!info ? (
                      <span className="text-slate-400">—</span>
                    ) : info.charged.length === 0 ? (
                      <span className="text-slate-500">None</span>
                    ) : (
                      <>
                        <span className="font-semibold text-slate-900">
                          {formatMoney(info.total)}
                        </span>
                        {info.charged.map((c) => (
                          <span
                            key={c.headId}
                            className="block text-xs text-slate-500"
                          >
                            {c.name} {formatMoney(c.demand)}
                          </span>
                        ))}
                      </>
                    )}
                  </td>
                )}
                <td>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {renderActions(member)}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const deleteReceipts = memberToDelete ? receiptCountFor(memberToDelete) : 0;
  const transferPreview =
    memberToTransfer && transferDateValue !== null
      ? {
          sellerTill: monthYear(lastChargeableMonth(transferDateValue)),
          buyerFrom: monthYear(firstChargeableMonth(transferDateValue)),
        }
      : null;

  /** Wing, flat, name and contact – shared by the add and edit forms. */
  const renderMemberFields = (prefix: string, nameHint?: ReactNode) => (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Wing" htmlFor={`${prefix}-wing`} required>
          <input
            id={`${prefix}-wing`}
            type="text"
            required
            value={formData.wing}
            onChange={(e) => setFormData({ ...formData, wing: e.target.value })}
            className="input"
            placeholder="e.g. A"
          />
        </Field>
        <Field label="Flat number" htmlFor={`${prefix}-flat`} required>
          <input
            id={`${prefix}-flat`}
            type="text"
            required
            value={formData.flatNumber}
            onChange={(e) =>
              setFormData({ ...formData, flatNumber: e.target.value })
            }
            className="input"
            placeholder="e.g. A-101"
          />
        </Field>
      </div>
      <Field
        label="Member name"
        htmlFor={`${prefix}-name`}
        required
        hint={nameHint}
      >
        <input
          id={`${prefix}-name`}
          type="text"
          required
          value={formData.name}
          onChange={(e) => setFormData({ ...formData, name: e.target.value })}
          className="input"
          placeholder="e.g. Suresh P. Joshi"
        />
      </Field>
      <Field label="Contact number" htmlFor={`${prefix}-contact`} required>
        <input
          id={`${prefix}-contact`}
          type="tel"
          required
          value={formData.contactNumber}
          onChange={(e) =>
            setFormData({
              ...formData,
              contactNumber: e.target.value,
            })
          }
          className="input"
          placeholder="e.g. 98765 43210"
        />
      </Field>
      <Field
        label="E-mail (optional)"
        htmlFor={`${prefix}-email`}
        hint="For sending bills, receipts and reminders by e-mail."
      >
        <input
          id={`${prefix}-email`}
          type="email"
          value={formData.email}
          onChange={(e) => setFormData({ ...formData, email: e.target.value })}
          className="input"
          placeholder="e.g. name@example.com"
        />
      </Field>
      <Field
        label="Post in the society"
        htmlFor={`${prefix}-post`}
        hint={
          canManage
            ? "Chairman, Secretary and Treasurer can keep the books; committee members can see them; members see only their own flat. Access goes to the e-mail above."
            : "Only the society's admin changes posts."
        }
      >
        <select
          id={`${prefix}-post`}
          className="input"
          value={formData.post}
          disabled={!canManage}
          onChange={(e) => setFormData({ ...formData, post: e.target.value })}
        >
          <option value="">Member</option>
          {POSTS.map((p) => (
            <option key={p} value={p}>
              {POST_LABELS[p]}
            </option>
          ))}
        </select>
      </Field>
    </>
  );

  const closeEditModal = () => {
    setIsEditModalOpen(false);
    setMemberToEdit(null);
  };

  const closeDeleteModal = () => {
    setIsDeleteModalOpen(false);
    setMemberToDelete(null);
  };

  const radioCardClass = (checked: boolean) =>
    `flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors ${
      checked
        ? "border-blue-500 bg-blue-50"
        : "border-slate-200 hover:border-slate-300"
    }`;

  return (
    <div className="page">
      <PageHeader
        title="Members"
        description="Flats and their owners. When a flat is sold, use Transfer flat so each owner is charged only for their months."
        actions={
          canEdit ? (
            <button
              type="button"
              onClick={openAddMember}
              className="btn btn-primary"
            >
              <Icon name="plus" />
              Add member
            </button>
          ) : undefined
        }
      />

      {loading ? (
        <PageLoader />
      ) : members.length === 0 ? (
        <div className="card">
          <EmptyState
            icon="users"
            title="No members yet"
            description="Add each flat with its owner's name and phone number. You can then set demands and record payments."
            action={
              canEdit ? (
                <button
                  type="button"
                  onClick={() => setIsModalOpen(true)}
                  className="btn btn-primary"
                >
                  <Icon name="plus" />
                  Add first member
                </button>
              ) : undefined
            }
          />
        </div>
      ) : (
        <div className="space-y-6">
          {!showDemandColumn && (
            <Alert
              tone="info"
              action={
                <Link href={demandsPath} className="btn btn-secondary btn-sm">
                  Add demands
                </Link>
              }
            >
              No demands are set for this year yet. Add them to see what each
              flat is charged.
            </Alert>
          )}

          {pendingAccess.length > 0 && (
            <Alert
              tone="warning"
              title="Access doesn't match the posts"
              action={
                <button type="button" className="btn btn-primary btn-sm" onClick={applyAccess} disabled={accessBusy}>
                  {accessBusy ? "Saving…" : "Update access"}
                </button>
              }
            >
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {pendingAccess.map((c) => (
                  <li key={c.key}>{describeChange(c)}</li>
                ))}
              </ul>
            </Alert>
          )}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-sm">
              <Icon
                name="search"
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="input"
                style={{ paddingLeft: "2.25rem", paddingRight: "2.5rem" }}
                placeholder="Search by name, wing or flat no."
                aria-label="Search members by name, wing or flat number"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="btn btn-ghost btn-icon btn-sm absolute right-1 top-1/2 -translate-y-1/2"
                  aria-label="Clear search"
                >
                  <Icon name="x" />
                </button>
              )}
            </div>
            <p className="text-sm text-slate-500">
              {currentMembers.length} current
              {formerMembers.length > 0
                ? ` · ${formerMembers.length} former`
                : ""}
            </p>
          </div>

          <Section
            title={
              <span className="flex items-center gap-2">
                Current members
                <Badge tone="slate">{shownCurrent.length}</Badge>
              </span>
            }
            flush
          >
            {shownCurrent.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500 sm:px-5">
                {query
                  ? `No current members match “${search.trim()}”.`
                  : "No current members."}
              </p>
            ) : (
              <>
                {renderCards(shownCurrent)}
                {renderTable(shownCurrent)}
              </>
            )}
          </Section>

          {shownFormer.length > 0 && (
            <section className="card overflow-hidden">
              <div
                className={`flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 ${
                  formerOpen ? "border-b border-slate-200" : ""
                }`}
              >
                <div className="min-w-0">
                  <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
                    Former members
                    <Badge tone="slate">{shownFormer.length}</Badge>
                  </h2>
                  <p className="mt-0.5 text-sm text-slate-500">
                    Owners who sold their flat. They stay here so their
                    payments and dues remain in the ledger for the months they
                    were members.
                  </p>
                </div>
                {!query && (
                  <button
                    type="button"
                    onClick={() => setShowFormer((v) => !v)}
                    className="btn btn-secondary btn-sm self-start sm:self-center"
                    aria-expanded={formerOpen}
                    aria-controls="former-members"
                  >
                    {formerOpen ? "Hide" : "Show"}
                    <Icon
                      name="chevronDown"
                      className={`h-4 w-4 transition-transform ${
                        formerOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                )}
              </div>
              {formerOpen && (
                <div id="former-members">
                  {renderCards(shownFormer)}
                  {renderTable(shownFormer)}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* Add member */}
      <Modal
        isOpen={isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title="Add member"
        description="A flat and its owner."
      >
        <form onSubmit={handleAddMember} className="space-y-4">
          {renderMemberFields("add-member")}
          <Field
            label="Member since (optional)"
            hint={
              <>
                Leave empty for existing members. Demands are charged from the
                first month starting on or after this date. If this person
                bought a flat from a current member, use &quot;Transfer
                flat&quot; on the seller instead.
              </>
            }
          >
            <DatePicker
              value={formData.joinDate}
              onChange={(value) => setFormData({ ...formData, joinDate: value })}
              className="w-full"
            />
          </Field>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setIsModalOpen(false)}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn btn-primary"
            >
              {submitting ? "Adding…" : "Add member"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit member */}
      <Modal
        isOpen={isEditModalOpen}
        onClose={closeEditModal}
        title="Edit member"
        description={
          memberToEdit && formatMemberLabel(memberToEdit)
            ? `Flat ${formatMemberLabel(memberToEdit)}`
            : undefined
        }
      >
        <form onSubmit={handleUpdateMember} className="space-y-4">
          {renderMemberFields(
            "edit-member",
            <span className="text-amber-700">
              Only correct the spelling here. If the flat was sold, use
              &quot;Transfer flat&quot; – renaming would move this
              member&apos;s past payments to the new owner.
            </span>,
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Member since">
              <DatePicker
                value={formData.joinDate}
                onChange={(value) =>
                  setFormData({ ...formData, joinDate: value })
                }
                className="w-full"
              />
            </Field>
            <Field label="Left / transferred on">
              <DatePicker
                value={formData.exitDate}
                onChange={(value) =>
                  setFormData({ ...formData, exitDate: value })
                }
                className="w-full"
              />
            </Field>
          </div>
          {(memberToEdit?.previousMemberId || memberToEdit?.nextMemberId) && (
            <Alert tone="info">
              This member is part of a flat transfer. Changing the transfer
              date here also updates it for the{" "}
              {memberToEdit?.previousMemberId ? "seller" : "buyer"}.
            </Alert>
          )}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={closeEditModal}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn btn-primary"
            >
              {submitting ? "Saving…" : "Save changes"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Transfer flat */}
      <Modal
        isOpen={!!memberToTransfer}
        onClose={() => setMemberToTransfer(null)}
        title={`Transfer flat ${
          memberToTransfer ? formatMemberLabel(memberToTransfer) : ""
        }`}
        description={
          <>
            <span className="font-semibold text-slate-700">
              {memberToTransfer?.name}
            </span>{" "}
            is selling this flat. They stay in the records as a former member
            with all their payments, and a new member is added for the same
            flat.
          </>
        }
      >
        <form onSubmit={handleTransfer} className="space-y-4">
          <Field label="Transfer date" required>
            <DatePicker
              required
              value={transferForm.transferDate}
              onChange={(value) =>
                setTransferForm({ ...transferForm, transferDate: value })
              }
              className="w-full"
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="New owner's name" htmlFor="transfer-name" required>
              <input
                id="transfer-name"
                type="text"
                required
                value={transferForm.name}
                onChange={(e) =>
                  setTransferForm({ ...transferForm, name: e.target.value })
                }
                className="input"
                placeholder="e.g. Suresh P. Joshi"
              />
            </Field>
            <Field label="New owner's contact number" htmlFor="transfer-contact">
              <input
                id="transfer-contact"
                type="tel"
                value={transferForm.contactNumber}
                onChange={(e) =>
                  setTransferForm({
                    ...transferForm,
                    contactNumber: e.target.value,
                  })
                }
                className="input"
              />
            </Field>
            <Field label="New owner's e-mail (optional)" htmlFor="transfer-email">
              <input
                id="transfer-email"
                type="email"
                value={transferForm.email}
                onChange={(e) => setTransferForm({ ...transferForm, email: e.target.value })}
                className="input"
              />
            </Field>
          </div>

          <fieldset>
            <legend className="label">
              Seller&apos;s balance on the transfer date
            </legend>
            <div className="space-y-2">
              <label
                className={radioCardClass(transferForm.balanceMode === "settle")}
              >
                <input
                  type="radio"
                  name="balanceMode"
                  className="mt-0.5 h-4 w-4 accent-blue-600"
                  checked={transferForm.balanceMode === "settle"}
                  onChange={() =>
                    setTransferForm({
                      ...transferForm,
                      balanceMode: "settle",
                    })
                  }
                />
                <span>
                  <span className="block font-semibold text-slate-900">
                    Settle with the seller (usual)
                  </span>
                  <span className="mt-0.5 block text-slate-600">
                    Any dues are collected from, and any advance is refunded
                    to, {memberToTransfer?.name || "the seller"}.
                  </span>
                </span>
              </label>
              <label
                className={radioCardClass(transferForm.balanceMode === "carry")}
              >
                <input
                  type="radio"
                  name="balanceMode"
                  className="mt-0.5 h-4 w-4 accent-blue-600"
                  checked={transferForm.balanceMode === "carry"}
                  onChange={() =>
                    setTransferForm({
                      ...transferForm,
                      balanceMode: "carry",
                    })
                  }
                />
                <span>
                  <span className="block font-semibold text-slate-900">
                    Carry to the new owner
                  </span>
                  <span className="mt-0.5 block text-slate-600">
                    The new owner takes over the seller&apos;s dues or advance
                    (only if the sale agreement says so).
                  </span>
                </span>
              </label>
            </div>
          </fieldset>

          {transferPreview && (
            <Alert tone="info">
              Monthly demands up to{" "}
              <span className="font-semibold">
                {transferPreview.sellerTill}
              </span>{" "}
              are charged to {memberToTransfer?.name}; from{" "}
              <span className="font-semibold">
                {transferPreview.buyerFrom}
              </span>{" "}
              to {transferForm.name.trim() || "the new owner"}, at the same
              amounts unless you change them in Demands. One-time demands go to
              whoever owns the flat on their date.
            </Alert>
          )}
          <p className="text-xs text-slate-500">
            Record any transfer premium separately as income under the
            &quot;Transfer Fee&quot; head.
          </p>

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setMemberToTransfer(null)}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="btn btn-primary"
            >
              {submitting ? "Saving…" : "Record transfer"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Undo transfer */}
      <Modal
        isOpen={!!memberToUndo}
        onClose={() => setMemberToUndo(null)}
        title="Undo transfer"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            Remove <span className="font-semibold">{memberToUndo?.name}</span>{" "}
            and make{" "}
            <span className="font-semibold">
              {memberById(memberToUndo?.previousMemberId)?.name ||
                "the seller"}
            </span>{" "}
            the current member of this flat again?
          </p>
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={() => setMemberToUndo(null)}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleUndoTransfer}
              disabled={submitting}
              className="btn btn-danger"
            >
              {submitting ? "Undoing…" : "Undo transfer"}
            </button>
          </div>
        </div>
      </Modal>

      {/* Delete member */}
      <Modal
        isOpen={isDeleteModalOpen}
        onClose={closeDeleteModal}
        title="Delete member"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            Delete <span className="font-semibold">{memberToDelete?.name}</span>
            {memberToDelete && formatMemberLabel(memberToDelete)
              ? ` (flat ${formatMemberLabel(memberToDelete)})`
              : ""}
            ? This can&apos;t be undone.
          </p>
          {deleteReceipts !== 0 && (
            <Alert tone="warning">
              {deleteReceipts === null
                ? "This member may have receipts recorded."
                : `This member has ${deleteReceipts} receipt${
                    deleteReceipts === 1 ? "" : "s"
                  } recorded.`}{" "}
              Deleting removes them from member ledgers and dues. If the flat
              was sold, cancel and use &quot;Transfer flat&quot; instead.
            </Alert>
          )}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={closeDeleteModal}
              className="btn btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleDeleteConfirm}
              disabled={deleting}
              className="btn btn-danger"
            >
              {deleting ? "Deleting…" : "Delete member"}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
