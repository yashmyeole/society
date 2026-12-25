"use client";

import { useState, useEffect, type ReactNode } from "react";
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
import { SavedNote } from "@/components/SavedNote";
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
  type DuesTransaction,
  type TransferBalanceMode,
  firstChargeableMonth,
  isFormerMember,
  lastChargeableMonth,
  membershipLabel,
  monthYear,
  orderMembersByFlat,
} from "@/lib/memberDues";
import { formatMoney } from "@/lib/format";
import {
  type MembersYear,
  type NamedEntries,
  type NamedOpenings,
  entriesOf,
  lockedYearsChanged,
  namedEntries,
  openingsToKeep,
  otherOwner,
  saleInLockedYears,
  duesBackToSeller,
  whyKept,
  yearsText,
} from "@/lib/memberChanges";
import { type MemberRegister, nextMemberNo, sharesOfFlat, sharesPassedOn, sharesText } from "@/lib/registers";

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
  register?: MemberRegister | null;
}

interface Society {
  name: string;
  invites?: Record<string, StoredInvite>;
  portal?: Record<string, { accountInvite?: AccountInviteMark }>;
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
  register?: MemberRegister | null;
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
  /** The shares go to the new owner with the flat. */
  passShares: true,
};

const dateOrEmpty = (value?: number | null) =>
  typeof value === "number" ? formatDate(value) : "";

/** Hide placeholders like "0" that were saved when no number was known. */
const hasContact = (value?: string) => Boolean(value && /[1-9]/.test(value));

export default function MembersPage() {
  const params = useParams();
  const societyId = params.id as string;
  // Members belong to the society, the same in every financial year.
  const [society, setSociety] = useState<Society | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  /** The society's years with their entries; null when they couldn't be read. */
  const [books, setBooks] = useState<{ years: MembersYear[]; entries: DuesTransaction[]; openings: NamedOpenings } | null>(null);
  const [loading, setLoading] = useState(true);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [memberToDelete, setMemberToDelete] = useState<Member | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [memberToEdit, setMemberToEdit] = useState<Member | null>(null);
  const [formData, setFormData] = useState(emptyForm);
  /** The form as it was opened. */
  const [openedForm, setOpenedForm] = useState(emptyForm);
  /** Older entries with a name that several members have, and whose the treasurer says they are. */
  const [toAsk, setToAsk] = useState<NamedEntries<DuesTransaction>["ask"]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState("");
  /** The seller's account in the year whose opening balances are to be changed by hand after a sale. */
  const [toChange, setToChange] = useState<{ href: string; label: string } | null>(null);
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
  }, [ownerId, societyId]);

  const fetchData = async () => {
    if (!ownerId || !societyId) return;

    try {
      setLoading(true);

      // Fetch society
      const societyRef = ref(db, `societies/${societyId}`);
      const societySnapshot = await get(societyRef);
      if (societySnapshot.exists()) {
        setSociety(societySnapshot.val() as Society);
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

      // The years and their entries: what a change of a member would do to them
      try {
        const years = await loadSocietyRecords<Omit<MembersYear, "id">>("financialYears", societyId, ownerId);
        const [entries, openings] = await Promise.all([
          loadYearTransactions<Omit<DuesTransaction, "id">>(
            years.map((y) => y.id),
            ownerId,
          ),
          // Not readable with older rules: nothing to use.
          get(ref(db, `personOpeningBalances/${societyId}`))
            .then((snap) => (snap.val() || {}) as NamedOpenings)
            .catch(() => ({})),
        ]);
        setBooks({ years: years.map((y) => ({ ...y, year: y.year || "" })), entries, openings });
      } catch (error) {
        console.error("Error reading the years:", error);
        setBooks(null);
      }
    } catch (error) {
      console.error("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };


  const memberById = (id?: string | null) =>
    id ? members.find((m) => m.id === id) : undefined;

  const receiptCountFor = (member: Member): number | null =>
    books ? entriesOf(member, members, books.years, books.entries).length : null;

  /** Asks before a change that alters an audited year. `advice`: how to avoid it. */
  const agreesToLocked = (labels: string[], advice = "") => {
    const list = Array.from(new Set(labels)).sort();
    return (
      !list.length ||
      window.confirm(`This changes the audited ${list.length === 1 ? "year" : "years"} ${yearsText(list)}.${advice ? ` ${advice}` : ""}\n\nSave it all the same?`)
    );
  };

  /** Two owners of one flat at the same time would both be billed. */
  const flatTakenMessage = (member: Pick<Member, "id" | "name" | "wing" | "flatNumber" | "joinDate" | "exitDate">) => {
    const other = otherOwner(members, member);
    if (!other) return "";
    const flat = formatMemberLabel(other);
    return other.exitDate
      ? `Flat ${flat} was ${other.name}'s until ${formatDate(other.exitDate)}. Fill in "Member since" with the day this member took it over, so that the flat isn't charged twice.`
      : `Flat ${flat} is already ${other.name}'s.\n\nSold? Use "Transfer flat" beside ${other.name}.\nJoint owner? Write both names in ${other.name}'s record. A second member would be billed as another flat.`;
  };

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
    const form = {
      wing: member.wing || "",
      flatNumber: member.flatNumber || "",
      name: member.name || "",
      contactNumber: member.contactNumber || "",
      email: member.email || "",
      post: isPost(member.post) ? member.post : "",
      joinDate: dateOrEmpty(member.joinDate),
      exitDate: dateOrEmpty(member.exitDate),
    };
    setFormData(form);
    setOpenedForm(form);
    setToAsk([]);
    setAnswers({});
    setIsEditModalOpen(true);
  };

  const handleDeleteConfirm = async () => {
    // Members with entries and both sides of a sale stay (whyKept).
    if (!memberToDelete || keptBecause) return;
    setDeleting(true);
    try {
      const updates: Record<string, unknown> = {
        [`members/${memberToDelete.id}`]: null,
      };
      // The member's statement links and member-portal copies go too.
      Object.assign(updates, await removePublicCopies({ kind: "member", societyId, memberId: memberToDelete.id }));
      // And the access their post gave (the admin's save).
      Object.assign(updates, postAccessUpdates(members.filter((m) => m.id !== memberToDelete.id)));
      const { id: _deletedId, ...deletedRecord } = memberToDelete;
      void _deletedId;
      await saveChanges(updates, {
        societyId,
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
    const typed = { id: "", name: formData.name.trim(), wing: formData.wing.trim(), flatNumber: formData.flatNumber.trim(), joinDate };
    const taken = flatTakenMessage(typed);
    if (taken) {
      alert(taken);
      return;
    }
    const after = [...members, { ...typed, id: "new" }];
    const named = books ? namedEntries(books.entries, books.years, members, after) : null;
    const locked = books ? [...lockedYearsChanged(books.years, members, after), ...(named?.lockedYears || [])] : [];
    if (!agreesToLocked(locked, 'To leave it as it was audited, fill in "Member since".')) return;

    setSubmitting(true);
    try {
      const id = newKey("members");
      const memberNo = nextMemberNo(members);
      const record = {
        wing: typed.wing,
        flatNumber: typed.flatNumber,
        name: typed.name,
        contactNumber: formData.contactNumber,
        email: formData.email.trim(),
        post: canManage && isPost(formData.post) ? formData.post : null,
        joinDate,
        ...(memberNo ? { register: { memberNo } } : {}),
        societyId,
        userId: ownerId || user.uid,
        createdAt: Date.now(),
      };
      await saveChanges(
        { [`members/${id}`]: record, ...entryUpdates(named?.keep), ...postAccessUpdates([...members, { ...record, id }]) },
        {
          societyId,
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

  /** Older entries that have only a name get the member they belong to. */
  const entryUpdates = (keep: Record<string, string> = {}): Record<string, string> =>
    Object.fromEntries(Object.entries(keep).map(([id, memberId]) => [`transactions/${id}/memberId`, memberId]));

  const formatMemberLabel = (member: Pick<Member, "wing" | "flatNumber">) => {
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

    const memberId = memberToEdit.id;
    // Only what was changed here is saved: the register, a sale or a phone
    // number saved meanwhile on another computer stays.
    const typed = {
      wing: formData.wing.trim(),
      flatNumber: formData.flatNumber.trim(),
      name: formData.name.trim(),
      contactNumber: formData.contactNumber,
      email: formData.email.trim(),
      // Only the admin gives posts (they decide who can open the books).
      ...(canManage ? { post: isPost(formData.post) ? formData.post : null } : {}),
      joinDate,
      exitDate,
    };
    const changed = Object.fromEntries(
      Object.entries(typed).filter(([key, value]) => (value || "") !== (memberToEdit[key as keyof typeof typed] || "")),
    ) as Partial<typeof typed>;
    if (!Object.keys(changed).length) {
      closeEditModal();
      return;
    }
    const edited: Member = { ...memberToEdit, ...typed };
    if (["wing", "flatNumber", "joinDate", "exitDate"].some((key) => key in changed)) {
      const taken = flatTakenMessage(edited);
      if (taken) {
        alert(taken);
        return;
      }
    }
    // Both sides of a sale have the same date.
    const after = members.map((m) =>
      m.id === memberId ? edited : m.id === seller?.id ? { ...m, exitDate: joinDate } : m.id === buyer?.id ? { ...m, joinDate: exitDate } : m,
    );
    if ("name" in changed && !books) {
      alert("Couldn't read the entries of this member, so the name can't be changed now. Please reload the page and try again.");
      return;
    }
    const named = books ? namedEntries(books.entries, books.years, members, after) : null;
    const openings = books ? openingsToKeep(books.openings, books.years, memberToEdit, edited) : null;
    if (named?.ask.some((a) => !answers[a.entry.id])) {
      setToAsk(named.ask);
      return;
    }
    if (books && !agreesToLocked([...lockedYearsChanged(books.years, members, after), ...(named?.lockedYears || []), ...(openings?.lockedYears || [])])) return;

    setSubmitting(true);
    try {
      const updates: Record<string, unknown> = {
        ...Object.fromEntries(Object.entries(changed).map(([key, value]) => [`members/${memberId}/${key}`, value])),
        ...entryUpdates(named?.keep),
        ...entryUpdates(Object.fromEntries((named?.ask || []).map((a) => [a.entry.id, answers[a.entry.id]]))),
        ...openings?.updates,
      };
      // Keep both sides of a flat transfer on the same date. An admission date
      // that only repeated the old one goes: the register then follows the sale.
      const movedOn = (m: Member) => {
        if (m.joinDate && m.register?.admissionDate === m.joinDate) updates[`members/${m.id}/register/admissionDate`] = null;
      };
      if ("joinDate" in changed) {
        movedOn(memberToEdit);
        if (seller) updates[`members/${seller.id}/exitDate`] = joinDate;
      }
      if (buyer && "exitDate" in changed) {
        movedOn(buyer);
        updates[`members/${buyer.id}/joinDate`] = exitDate;
      }
      // A changed e-mail no longer sees the member's statements in the member portal.
      if ((memberToEdit.email || "") !== formData.email.trim()) {
        Object.assign(updates, await removeCopiesForOldEmail(societyId, memberId, formData.email.trim()));
      }
      // The post (or the e-mail it is for) may change who can open the books.
      Object.assign(
        updates,
        postAccessUpdates(after),
      );
      await saveChanges(updates, {
        societyId,
        action: "update",
        entity: "member",
        entityId: memberId,
        summary: `Changed member ${formData.name} (${[formData.wing, formData.flatNumber].filter(Boolean).join("-")})`,
        before: Object.fromEntries(Object.keys(changed).map((key) => [key, memberToEdit[key as keyof typeof changed] ?? null])),
        after: changed,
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
  /** The sale lies in a year that was locked with its own list of members. */
  const saleLocked = books && memberToTransfer && transferDateValue !== null ? saleInLockedYears(books.years, transferDateValue, transferForm.balanceMode === "carry") : null;
  const sellerAccount = saleLocked?.next && memberToTransfer ? `/society/${societyId}/year/${saleLocked.next.id}/ledger?member=${encodeURIComponent(memberToTransfer.id)}` : "";
  const nextOpenings = saleLocked?.next ? `FY ${yearsText([saleLocked.next.year])}` : "the next year, once it is added";
  /** Whose name the shares of the flat being sold are in; null when none are entered. */
  const shareHolder = memberToTransfer ? sharesOfFlat(memberToTransfer, members) : null;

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

    const sold = members.map((m) => (m.id === memberToTransfer.id ? { ...m, exitDate: transferDateValue, nextMemberId: "new" } : m));
    const bought = {
      id: "new",
      name: transferForm.name.trim(),
      wing: memberToTransfer.wing,
      flatNumber: memberToTransfer.flatNumber,
      joinDate: transferDateValue,
      previousMemberId: memberToTransfer.id,
      transferBalance: transferForm.balanceMode,
    };
    const named = books ? namedEntries(books.entries, books.years, members, [...sold, bought]) : null;
    if (
      books &&
      !agreesToLocked([...lockedYearsChanged(books.years, members, [...sold, bought]), ...(named?.lockedYears || [])], "Please look at the transfer date again.")
    )
      return;
    const passed = transferForm.passShares ? sharesPassedOn(shareHolder?.register) : null;
    const memberNo = nextMemberNo(members);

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
        ...(passed || memberNo ? { register: { ...passed, ...(memberNo ? { memberNo } : {}) } } : {}),
        societyId,
        userId: ownerId || user.uid,
        createdAt: Date.now(),
      };
      await saveChanges(
        {
          [`members/${memberToTransfer.id}/exitDate`]: transferDateValue,
          [`members/${memberToTransfer.id}/nextMemberId`]: buyerId,
          [`members/${buyerId}`]: buyerRecord,
          ...entryUpdates(named?.keep),
          // An office bearer who sold the flat loses the access the post gave
          // (from the transfer date; a later date is caught on Members then).
          ...postAccessUpdates([
            ...members.map((m) => (m.id === memberToTransfer.id ? { ...m, exitDate: transferDateValue } : m)),
            { ...buyerRecord, id: buyerId },
          ]),
        },
        {
          societyId,
          action: "create",
          entity: "member",
          entityId: buyerId,
          summary: `Flat ${[memberToTransfer.wing, memberToTransfer.flatNumber].filter(Boolean).join("-")} transferred from ${memberToTransfer.name} to ${buyerRecord.name} on ${formatDate(transferDateValue)}${passed ? `, with the shares (${sharesText(passed)})` : ""}`,
          after: buyerRecord,
        },
      );
      setSaved(
        `Flat ${formatMemberLabel(memberToTransfer)} is ${buyerRecord.name}'s from ${formatDate(transferDateValue)}. ${
          passed
            ? `The shares are now in their name (${sharesText(passed)}).`
            : `The shares aren't in their name yet: enter them in the year's Registers when the certificate is transferred.`
        }${saleLocked ? ` Now change the opening balances of both owners in ${nextOpenings}.` : ""}`,
      );
      setToChange(sellerAccount ? { href: sellerAccount, label: `Open ${memberToTransfer.name}'s account` } : null);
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
    const after = members
      .filter((m) => m.id !== memberToUndo.id)
      .map((m) => (seller && m.id === seller.id ? { ...m, exitDate: null, nextMemberId: null } : m));
    const dues = seller && books ? duesBackToSeller(memberToUndo, seller, books.years) : null;
    if (dues?.stop) {
      alert(dues.stop);
      return;
    }
    if (books && !agreesToLocked(lockedYearsChanged(books.years, members, after))) return;
    setSubmitting(true);
    try {
      const updates: Record<string, unknown> = {
        ...dues?.updates,
        [`members/${memberToUndo.id}`]: null,
      };
      if (seller) {
        updates[`members/${seller.id}/exitDate`] = null;
        updates[`members/${seller.id}/nextMemberId`] = null;
      }
      // The removed owner's statement links and member-portal copies go too.
      Object.assign(updates, await removePublicCopies({ kind: "member", societyId, memberId: memberToUndo.id }));
      // The seller is a member again: so is the access of their post.
      Object.assign(updates, postAccessUpdates(after));
      await saveChanges(updates, {
        societyId,
        action: "delete",
        entity: "member",
        entityId: memberToUndo.id,
        summary: `Undid the transfer of flat ${[memberToUndo.wing, memberToUndo.flatNumber].filter(Boolean).join("-")} to ${memberToUndo.name}`,
        before: { buyer: memberToUndo.name, seller: seller?.name || null, transferDate: memberToUndo.joinDate ?? null, register: memberToUndo.register || null },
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

  /** What undoing the sale moves back to the seller's account. */
  const sellerBack = memberById(memberToUndo?.previousMemberId);
  const undoing = memberToUndo && sellerBack && books ? duesBackToSeller(memberToUndo, sellerBack, books.years) : null;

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

  const openAddMember = () => {
    setFormData(emptyForm);
    setOpenedForm(emptyForm);
    setIsModalOpen(true);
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
            </dl>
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
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((member) => {
            const period = membershipLabel(member);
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

  const keptBecause = !memberToDelete
    ? ""
    : books
      ? whyKept(memberToDelete, members, books.years, books.entries)
      : "Couldn't read the entries of this member, so they can't be deleted now. Please reload the page and try again.";
  const lockedByDelete =
    memberToDelete && books && !keptBecause
      ? lockedYearsChanged(
          books.years,
          members,
          members.filter((m) => m.id !== memberToDelete.id),
        )
      : [];
  const typedSomething = JSON.stringify(formData) !== JSON.stringify(openedForm);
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
        <Field label="Wing (optional)" htmlFor={`${prefix}-wing`}>
          <input
            id={`${prefix}-wing`}
            type="text"
            value={formData.wing}
            onChange={(e) => setFormData({ ...formData, wing: e.target.value })}
            className="input"
            placeholder="e.g. A"
          />
        </Field>
        <Field label="Flat number" htmlFor={`${prefix}-flat`} required hint="Without the wing.">
          <input
            id={`${prefix}-flat`}
            type="text"
            required
            value={formData.flatNumber}
            onChange={(e) =>
              setFormData({ ...formData, flatNumber: e.target.value })
            }
            className="input"
            placeholder="e.g. 101"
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
      <Field label="Contact number (optional)" htmlFor={`${prefix}-contact`}>
        <input
          id={`${prefix}-contact`}
          type="tel"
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
            description="Add each flat with its owner's name and phone number. You can then set the charges and record payments."
            action={
              canEdit ? (
                <button
                  type="button"
                  onClick={openAddMember}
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
        description="A flat and its owner. Joint owners: write both names in one record."
        unsaved={typedSomething}
      >
        <form onSubmit={handleAddMember} className="space-y-4">
          {renderMemberFields("add-member")}
          <Field
            label="Member since (optional)"
            hint={
              <>
                Leave empty for members of long standing. Charges begin with the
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
        unsaved={typedSomething}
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
          <p className="text-xs text-slate-500">
            These dates decide which months this member is charged. Flat sold? Don&apos;t type a date here: use
            &quot;Transfer flat&quot;.
          </p>
          {toAsk.length > 0 && (
            <Alert tone="warning" title={`Whose ${toAsk.length === 1 ? "entry is this" : "entries are these"}?`}>
              <p>
                Several members have this name, and older entries were saved with the name only. Choose the member, so that
                the money stays in the right account.
              </p>
              <div className="mt-3 space-y-3">
                {toAsk.map(({ entry, members: ids }) => (
                  <Field
                    key={entry.id}
                    label={`${entry.expenseType || entry.incomeType || (entry.transactionType === "expense" ? "Paid" : "Received")} ${formatMoney(entry.amount)} on ${formatDate(entry.date)}`}
                    htmlFor={`whose-${entry.id}`}
                    required
                  >
                    <select
                      id={`whose-${entry.id}`}
                      className="input"
                      required
                      value={answers[entry.id] || ""}
                      onChange={(e) => setAnswers({ ...answers, [entry.id]: e.target.value })}
                    >
                      <option value="">Choose…</option>
                      {ids.map((id) => {
                        const m = memberById(id);
                        return m ? (
                          <option key={id} value={id}>
                            {[formatMemberLabel(m), m.name].filter(Boolean).join(" ")}
                          </option>
                        ) : null;
                      })}
                    </select>
                  </Field>
                ))}
              </div>
            </Alert>
          )}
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
        unsaved={JSON.stringify(transferForm) !== JSON.stringify(emptyTransferForm)}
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

          {shareHolder ? (
            <fieldset>
              <legend className="label">Shares: {sharesText(shareHolder.register)}</legend>
              <div className="space-y-2">
                {[
                  {
                    pass: true,
                    title: "Transferred with the flat (usual)",
                    text: "The certificate and its numbers stay the same. They go into the registers under the new owner.",
                  },
                  {
                    pass: false,
                    title: "Not yet",
                    text: `They stay in ${shareHolder.name}'s name until you enter them for the new owner in Registers.`,
                  },
                ].map((o) => (
                  <label key={o.title} className={radioCardClass(transferForm.passShares === o.pass)}>
                    <input
                      type="radio"
                      name="passShares"
                      className="mt-0.5 h-4 w-4 accent-blue-600"
                      checked={transferForm.passShares === o.pass}
                      onChange={() => setTransferForm({ ...transferForm, passShares: o.pass })}
                    />
                    <span>
                      <span className="block font-semibold text-slate-900">{o.title}</span>
                      <span className="mt-0.5 block text-slate-600">{o.text}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <p className="text-sm text-slate-600">
              No shares are entered for this flat yet. Enter the new owner&apos;s share certificate in the year&apos;s
              Registers.
            </p>
          )}

          {transferPreview && saleLocked && (
            <Alert tone="warning" title={`FY ${yearsText(saleLocked.locked)} ${saleLocked.locked.length === 1 ? "is locked and stays as it was" : "are locked and stay as they were"} audited`}>
              There all charges stay with {memberToTransfer?.name}, also those after the sale, and nothing goes to{" "}
              {transferForm.name.trim() || "the new owner"}. After saving, change the opening balances of both by hand in {nextOpenings}: lower{" "}
              {memberToTransfer?.name}&apos;s by the charges from {transferPreview.buyerFrom} on
              {transferForm.balanceMode === "carry" ? " and the balance taken over" : ""}, and enter the same amount for{" "}
              {transferForm.name.trim() || "the new owner"}.{" "}
              {sellerAccount && (
                <Link href={sellerAccount} className="link" target="_blank">
                  Open {memberToTransfer?.name}&apos;s account in {nextOpenings}
                </Link>
              )}
            </Alert>
          )}
          {transferPreview && !saleLocked && (
            <Alert tone="info">
              Monthly charges up to{" "}
              <span className="font-semibold">
                {transferPreview.sellerTill}
              </span>{" "}
              go to {memberToTransfer?.name}; from{" "}
              <span className="font-semibold">
                {transferPreview.buyerFrom}
              </span>{" "}
              to {transferForm.name.trim() || "the new owner"}, at the same
              amounts unless you change them in Charges &amp; interest. One-time
              charges go to whoever owns the flat on their date.
            </Alert>
          )}
          <p className="text-xs text-slate-500">
            When the transfer fee or premium is received, add it in Money in
            &amp; out under &quot;Transfer Fee&quot;. It goes to the Reserve Fund
            by itself.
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
          {undoing?.text && <p className="text-sm text-slate-700">{undoing.text}</p>}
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
          {!keptBecause && (
            <p className="text-sm text-slate-700">
              Delete <span className="font-semibold">{memberToDelete?.name}</span>
              {memberToDelete && formatMemberLabel(memberToDelete)
                ? ` (flat ${formatMemberLabel(memberToDelete)})`
                : ""}
              ? This can&apos;t be undone.
            </p>
          )}
          {keptBecause ? (
            <Alert tone="warning" title="This member can't be deleted">
              {keptBecause}
            </Alert>
          ) : (
            lockedByDelete.length > 0 && (
              <Alert tone="warning">
                This changes the audited {lockedByDelete.length === 1 ? "year" : "years"} {yearsText(lockedByDelete)}:
                what this member was charged there goes too.
              </Alert>
            )
          )}
          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <button
              type="button"
              onClick={closeDeleteModal}
              className="btn btn-secondary"
            >
              {keptBecause ? "Close" : "Cancel"}
            </button>
            {!keptBecause && (
              <button
                type="button"
                onClick={handleDeleteConfirm}
                disabled={deleting}
                className="btn btn-danger"
              >
                {deleting ? "Deleting…" : "Delete member"}
              </button>
            )}
          </div>
        </div>
      </Modal>
      {saved && (
        <SavedNote
          text={saved}
          action={
            toChange && (
              <Link href={toChange.href} className="link">
                {toChange.label}
              </Link>
            )
          }
          onClose={() => setSaved("")}
        />
      )}
    </div>
  );
}
