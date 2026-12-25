"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useParams } from "next/navigation";
import { ref, get } from "firebase/database";
import { db } from "@/lib/firebase";
import { SaveDataError, changedPaths } from "@/lib/updatePaths";
import { membersOfYear } from "@/lib/lockedMembers";
import { useYearAccess } from "@/context/SocietyAccess";
import { loadSocietyRecords } from "@/lib/access";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { DatePicker } from "@/components/DatePicker";
import { Icon } from "@/components/Icon";
import { InterestSettingsCard } from "@/components/InterestSettingsCard";
import {
  Alert,
  EmptyState,
  Field,
  PageHeader,
  PageLoader,
  Section,
} from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { demandHeadOptions } from "@/lib/transactionHeads";
import {
  amountsSince,
  chargePeriods,
  chargesToCopy,
  earlierAmounts,
  firstMonthChanged,
  firstUnbilled,
  monthText,
  monthsToChange,
  nameTaken,
  sameAmounts,
  savedMeanwhile,
} from "@/lib/charges";
import { type IssuedBills, monthKey, yearMonths } from "@/lib/reports";
import {
  type DemandAmounts,
  type DemandFrequency,
  type DemandHead,
  type DemandMode,
  type DuesMember,
  type MemberDuesRecord,
  DEFAULT_PAID_VIA,
  DEMAND_FREQUENCY_OPTIONS,
  DEMAND_NAME_SUGGESTIONS,
  DUES_INCOME_TYPES,
  billDueDate,
  buildYearStatements,
  demandHeadRecord,
  findPreviousYear,
  formatMemberLocation,
  frequencyLabel,
  frequencyMonths,
  frequencyPer,
  paidViaForPurpose,
  getFinancialYearRange,
  isInterestOn,
  isMemberActiveInYear,
  membershipLabel,
  normaliseDemands,
  normaliseInterest,
  orderMembersByFlat,
} from "@/lib/memberDues";

interface FinancialYearRecord {
  year: string;
  societyId?: string;
  userId?: string;
  createdAt?: number;
  demands?: Record<string, unknown>;
  maintenance?: unknown;
  memberDues?: Record<string, MemberDuesRecord>;
  interest?: Parameters<typeof normaliseInterest>[0];
  issuedBills?: Record<string, IssuedBills>;
  billsSent?: Record<string, unknown>;
}

interface FinancialYearEntry extends FinancialYearRecord {
  id: string;
}

interface Society {
  name: string;
}

interface MemberRecord {
  name?: string;
  wing?: string;
  flatNumber?: string;
  societyId?: string;
  userId?: string;
  joinDate?: number | null;
  exitDate?: number | null;
  previousMemberId?: string | null;
  nextMemberId?: string | null;
  transferBalance?: DuesMember["transferBalance"];
}

interface DemandForm {
  id: string | null;
  name: string;
  frequency: DemandFrequency;
  mode: DemandMode;
  amount: string;
  dueDate: string;
  incomeHead: string;
  // The income head was chosen by hand; otherwise it follows the purpose.
  customPaidVia: boolean;
  memberAmounts: Record<string, string>;
  // The month the amounts hold from ("2026-12"); "" is the beginning, null: not chosen yet.
  from: string | null;
  // First and last month of the charge; "" is that of the year.
  firstMonth: string;
  lastMonth: string;
}

const paidViaOptions = demandHeadOptions;

const thereAlready = (name: string) => `There is already a charge called "${name}" in this year.`;

const parseAmount = (value: string): number | null => {
  if (value.trim() === "") return null;
  const n = parseFloat(value);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};

export default function DemandsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  // The society name now shows in the breadcrumbs of the year layout.
  const [, setSociety] = useState<Society | null>(null);
  const [year, setYear] = useState<FinancialYearRecord | null>(null);
  const [societyYears, setSocietyYears] = useState<FinancialYearEntry[]>([]);
  const [members, setMembers] = useState<DuesMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<DemandForm | null>(null);
  const [memberSearch, setMemberSearch] = useState("");
  const [fillAmount, setFillAmount] = useState("");
  // The interest card is loaded anew when the charges change; after copying them it offers last year's interest.
  const [chargesSaved, setChargesSaved] = useState(0);
  const [offerInterest, setOfferInterest] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const { ownerId, canEdit } = useYearAccess();

  useEffect(() => {
    fetchData();
  }, [ownerId, societyId, yearId]);

  const fetchData = async () => {
    if (!ownerId || !societyId || !yearId) return;
    try {
      setLoading(true);

      const societySnapshot = await get(ref(db, `societies/${societyId}`));
      if (societySnapshot.exists()) {
        setSociety(societySnapshot.val() as Society);
      }

      const yearSnapshot = await get(ref(db, `financialYears/${yearId}`));
      if (yearSnapshot.exists()) {
        setYear(yearSnapshot.val() as FinancialYearRecord);
      }

      const memberRecords = await loadSocietyRecords<MemberRecord>("members", societyId, ownerId);
      setMembers(
        orderMembersByFlat(
          membersOfYear(yearSnapshot.val() as { lock?: unknown } | null, memberRecords).map((value) => ({
            id: value.id,
            name: value.name || "",
            wing: value.wing || "",
            flatNumber: value.flatNumber || "",
            joinDate: value.joinDate ?? null,
            exitDate: value.exitDate ?? null,
            previousMemberId: value.previousMemberId ?? null,
            nextMemberId: value.nextMemberId ?? null,
            transferBalance: value.transferBalance ?? null,
          })),
        ),
      );

      try {
        setSocietyYears(
          await loadSocietyRecords<FinancialYearRecord>("financialYears", societyId, ownerId),
        );
      } catch (error) {
        console.error("Error fetching financial years:", error);
        setSocietyYears([]);
      }
    } catch (error) {
      console.error("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };

  const yearLabel = year?.year || "";
  const heads = useMemo(() => normaliseDemands(year), [year]);
  const notSavedYet = !year?.demands && heads.length > 0;
  const membersById = useMemo(
    () => new Map(members.map((m) => [m.id, m])),
    [members],
  );

  // Members who pay something this year (flats transferred mid-year show
  // both owners, each for their own months).
  const yearMembers = useMemo(
    () => members.filter((m) => isMemberActiveInYear(m, yearLabel)),
    [members, yearLabel],
  );

  const statements = useMemo(
    () =>
      buildYearStatements({
        members,
        yearLabel,
        demands: heads,
        transactions: [],
      }),
    [members, yearLabel, heads],
  );

  const headTotals = useMemo(() => {
    const totals: Record<string, { total: number; flats: number }> = {};
    heads.forEach((h) => (totals[h.id] = { total: 0, flats: 0 }));
    statements.forEach((s) => {
      s.charges.forEach((c) => {
        if (!totals[c.headId] || c.demand <= 0) return;
        totals[c.headId].total += c.demand;
        totals[c.headId].flats += 1;
      });
    });
    return totals;
  }, [heads, statements]);

  // To copy the charges from: last year, else the year entered before this one.
  const previousYear = useMemo(
    () =>
      findPreviousYear(
        societyYears,
        { id: yearId, year: yearLabel, createdAt: year?.createdAt },
        { nearest: true },
      ),
    [societyYears, yearId, yearLabel, year],
  );
  const previousHeads = useMemo(
    () => chargesToCopy(normaliseDemands(previousYear)),
    [previousYear],
  );

  const months = useMemo(() => yearMonths(yearLabel).map(monthKey), [yearLabel]);
  /** Months whose bills were issued or sent. */
  const billed = useMemo(
    () => [...Object.keys(year?.issuedBills || {}), ...Object.keys(year?.billsSent || {})].sort(),
    [year],
  );
  const lastBilled = billed[billed.length - 1] || "";

  // ---------------------------------------------------------------------
  // Editor
  // ---------------------------------------------------------------------

  const openEditor = (head?: DemandHead) => {
    setForm(
      head
        ? {
            id: head.id,
            name: head.name,
            frequency: head.frequency,
            mode: head.mode,
            amount: head.amount ? String(head.amount) : "",
            dueDate: head.dueDate ? formatDate(head.dueDate) : "",
            incomeHead: head.incomeHead,
            customPaidVia: head.incomeHead !== paidViaForPurpose(head.name),
            memberAmounts: Object.fromEntries(
              Object.entries(head.memberAmounts).map(([id, v]) => [
                id,
                String(v),
              ]),
            ),
            from: null,
            firstMonth: head.firstMonth || "",
            lastMonth: head.lastMonth || "",
          }
        : {
            id: null,
            name: heads.length === 0 ? "Maintenance" : "",
            frequency: "monthly",
            mode: "same",
            amount: "",
            dueDate: "",
            incomeHead: paidViaForPurpose(heads.length === 0 ? "Maintenance" : ""),
            customPaidVia: false,
            memberAmounts: {},
            from: null,
            firstMonth: "",
            lastMonth: "",
          },
    );
    setMemberSearch("");
    setFillAmount("");
    setTimeout(
      () => editorRef.current?.scrollIntoView({ behavior: "smooth" }),
      50,
    );
  };

  // Members shown in the editor: this year's members plus anybody who
  // already has an amount for this head.
  const editorMembers = useMemo(() => {
    if (!form) return [];
    const withAmount = new Set(Object.keys(form.memberAmounts));
    return members.filter(
      (m) => isMemberActiveInYear(m, yearLabel) || withAmount.has(m.id),
    );
  }, [form, members, yearLabel]);

  const visibleEditorMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return editorMembers;
    return editorMembers.filter((m) =>
      `${formatMemberLocation(m)} ${m.name}`.toLowerCase().includes(q),
    );
  }, [editorMembers, memberSearch]);

  /** The months the amounts in the form can hold from, and the one chosen or proposed (null: still to be chosen). */
  const whenOf = (f: DemandForm, amounts: DemandAmounts): { choices: string[]; from: string | null; changed: boolean } => {
    const saved = heads.find((h) => h.id === f.id);
    if (!saved || saved.frequency !== f.frequency || f.frequency === "one-time") return { choices: [], from: "", changed: false };
    const choices = monthsToChange(months, { frequency: f.frequency, firstMonth: f.firstMonth, lastMonth: f.lastMonth });
    const changed = !sameAmounts(saved, amounts);
    const since = amountsSince(saved);
    if (f.from !== null && (f.from === "" || choices.includes(f.from))) return { choices, from: f.from, changed };
    if (!changed) return { choices, from: since, changed };
    return { choices, from: choices.length ? firstUnbilled(choices, billed) || null : "", changed };
  };

  const formToHead = (f: DemandForm): DemandHead | string => {
    const name = f.name.trim();
    if (!name) return "Please enter what the charge is for.";
    if (nameTaken(heads, { id: f.id, name })) return thereAlready(name);
    const amount = f.mode === "same" ? parseAmount(f.amount) : 0;
    if (
      f.mode === "same" &&
      (amount === null || Number.isNaN(amount) || amount <= 0)
    ) {
      return "Please enter the amount charged to every flat.";
    }
    const memberAmounts: Record<string, number> = {};
    for (const [memberId, value] of Object.entries(f.memberAmounts)) {
      const n = parseAmount(value);
      if (n === null) continue;
      if (Number.isNaN(n)) {
        const member = membersById.get(memberId);
        return `Please enter a valid amount for ${member?.name || "a member"}.`;
      }
      memberAmounts[memberId] = n;
    }
    if (
      f.mode === "per-member" &&
      !Object.values(memberAmounts).some((v) => v > 0)
    ) {
      return "Enter an amount for at least one member.";
    }
    let dueDate: number | null = null;
    if (f.frequency === "one-time") {
      dueDate = parseDDMMYYYY(f.dueDate);
      if (dueDate === null) return "Please enter the date of the one-time charge.";
      const range = getFinancialYearRange(yearLabel);
      if (range && (dueDate < range.start || dueDate >= range.end)) {
        return `The date of the one-time charge must be within FY ${yearLabel}.`;
      }
    }
    const existing = heads.find((h) => h.id === f.id);
    const amounts: DemandAmounts = { mode: f.mode, amount: amount || 0, memberAmounts };
    const { from } = whenOf(f, amounts);
    if (from === null) return "Please choose from which month the new amount is charged.";
    if (f.firstMonth && f.lastMonth && f.lastMonth < f.firstMonth) {
      return "The last month can't be before the first month.";
    }
    const recurring = f.frequency !== "one-time";
    const earlier = existing && recurring && existing.frequency === f.frequency ? earlierAmounts(existing, amounts, from) : undefined;
    return {
      id: f.id || "",
      name,
      frequency: f.frequency,
      ...amounts,
      dueDate,
      incomeHead: f.incomeHead || DEFAULT_PAID_VIA,
      order:
        existing?.order ??
        heads.reduce((max, h) => Math.max(max, h.order), -1) + 1,
      ...(recurring && f.firstMonth ? { firstMonth: f.firstMonth } : {}),
      ...(recurring && f.lastMonth ? { lastMonth: f.lastMonth } : {}),
      ...(earlier ? { earlier } : {}),
    };
  };

  // Year total of the head being edited, for the preview line.
  const editorPreview = (() => {
    if (!form) return null;
    const head = formToHead(form);
    if (typeof head === "string") return null;
    const preview = buildYearStatements({
      members,
      yearLabel,
      demands: [{ ...head, id: head.id || "__new" }],
      transactions: [],
    });
    let total = 0;
    let flats = 0;
    preview.forEach((s) => {
      const demand = s.charges[0]?.demand || 0;
      if (demand > 0) {
        total += demand;
        flats += 1;
      }
    });
    return { total, flats };
  })();

  const savedHead = form?.id ? heads.find((h) => h.id === form.id) : undefined;
  const when = (() => {
    if (!form || !savedHead) return null;
    const memberAmounts: Record<string, number> = {};
    Object.entries(form.memberAmounts).forEach(([id, value]) => {
      const n = parseAmount(value);
      if (n !== null && !Number.isNaN(n)) memberAmounts[id] = n;
    });
    return whenOf(form, { mode: form.mode, amount: form.mode === "same" ? parseAmount(form.amount) || 0 : 0, memberAmounts });
  })();

  /** The first month that comes out differently with what is in the form, and the months of later changes that stay for what wasn't edited. */
  const { changedFrom, laterChanges } = (() => {
    const next = form && savedHead ? formToHead(form) : "";
    if (!savedHead || typeof next === "string") return { changedFrom: "", laterChanges: [] };
    const from = when?.changed ? when.from : null;
    return {
      changedFrom: firstMonthChanged(savedHead, next, months),
      laterChanges: from === null ? [] : chargePeriods(next, months).flatMap((p, i) => (i > 0 && p.from > from ? [monthText(p.from)] : [])),
    };
  })();

  /** The months a charge can end with: a bill for several months isn't cut. Not the last of the year, which is no end. */
  const lastMonths = (frequency: DemandFrequency): string[] => {
    const every = frequencyMonths(frequency) || 1;
    return months.filter((_, i) => i < months.length - 1 && (i + 1) % every === 0);
  };

  /** Which bill a one-time charge is on, and from when interest runs on it. */
  const oneTimeHint = (f: DemandForm): string => {
    const who = "Charged to whoever owns the flat on this date.";
    const date = parseDDMMYYYY(f.dueDate);
    if (date === null || !months.includes(monthKey(date))) return who;
    const bill = yearMonths(yearLabel).find((m) => m >= date);
    const interest = normaliseInterest(year?.interest);
    return `${who} ${
      bill ? `It is on the bill of ${formatDate(bill)}.` : "No bill of this year comes after it: tell the members with a notice. What isn't paid goes into next year's dues."
    }${isInterestOn(interest) ? ` To be paid by ${formatDate(billDueDate(date, interest.graceDays, "one-time"))}; interest runs after that.` : ""}`;
  };

  /** The charges as stored, with what someone else changed since the page was opened. */
  const showStored = (stored: Record<string, ReturnType<typeof demandHeadRecord>> | null) => {
    setYear((prev) =>
      prev
        ? {
            ...prev,
            demands: stored && Object.keys(stored).length > 0 ? stored : undefined,
            maintenance: undefined,
          }
        : prev,
    );
    setChargesSaved((n) => n + 1);
  };

  const writeHeads = async (next: DemandHead[], summary: string) => {
    const record: Record<string, ReturnType<typeof demandHeadRecord>> = {};
    next.forEach((h) => (record[h.id] = demandHeadRecord(h)));
    const path = `financialYears/${yearId}/demands`;
    const stored: typeof record | null = (await get(ref(db, path))).val();
    const twice = savedMeanwhile(normaliseDemands({ demands: stored }), heads, next);
    if (twice) {
      showStored(stored);
      throw new SaveDataError(thereAlready(twice.name));
    }
    // Writing `demands` replaces the old single maintenance setting. Only the charges
    // that changed are sent: someone else can have saved another one since the page was
    // opened, also when there was none then.
    await saveChanges(
      {
        ...changedPaths(path, year?.demands ? Object.fromEntries(heads.map((h) => [h.id, demandHeadRecord(h)])) : {}, record),
        [`financialYears/${yearId}/maintenance`]: null,
      },
      {
        societyId,
        yearId,
        action: "update",
        entity: "demands",
        summary,
        before: year?.demands || null,
        after: next.length > 0 ? record : null,
      },
    );
    showStored(await get(ref(db, path)).then((s) => s.val(), () => record));
  };

  const handleSave = async () => {
    if (!form) return;
    const head = formToHead(form);
    if (typeof head === "string") {
      alert(head);
      return;
    }
    const isNew = !head.id || !heads.some((h) => h.id === head.id);
    if (!head.id) head.id = newKey(`financialYears/${yearId}/demands`);
    setSaving(true);
    try {
      const next = heads.some((h) => h.id === head.id)
        ? heads.map((h) => (h.id === head.id ? head : h))
        : [...heads, head];
      const since = amountsSince(head) || head.firstMonth;
      await writeHeads(
        next,
        `${isNew ? "Added" : "Changed"} charge "${head.name}" – ${formatMoney(head.amount)} ${frequencyLabel(head.frequency).toLowerCase()}${
          since ? ` from ${monthText(since)}` : ""
        }${head.lastMonth ? ` till ${monthText(head.lastMonth)}` : ""}`,
      );
      setOfferInterest(false);
      setForm(null);
    } catch (error) {
      console.error("Error saving demand:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (head: DemandHead) => {
    if (
      !window.confirm(
        `Delete the charge "${head.name}" from the whole of FY ${yearLabel}? Every month of it goes out of the members' accounts.${
          head.frequency === "one-time" || frequencyMonths(head.frequency) === 12 ? "" : "\n\nTo stop it from a month on, press Cancel, then Edit, and choose its last month."
        }`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      await writeHeads(
        heads.filter((h) => h.id !== head.id),
        `Deleted charge "${head.name}"`,
      );
      if (form?.id === head.id) setForm(null);
    } catch (error) {
      console.error("Error deleting demand:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  /** Last year's interest, when this year has none yet. */
  const lastInterest = (() => {
    const last = normaliseInterest(previousYear?.interest);
    return isInterestOn(last) && !isInterestOn(normaliseInterest(year?.interest)) ? last : null;
  })();

  const handleCopyFromPrevious = async () => {
    if (!previousYear || previousHeads.length === 0) return;
    if (
      !window.confirm(
        `Copy ${previousHeads.map((h) => h.name).join(", ")} from FY ${previousYear.year}, with the amounts charged at the end of that year? One-time charges are not copied.${
          lastInterest ? `\n\nInterest on late payment was ${lastInterest.rate}% a year. It is filled in at the end of the page: check it and save it.` : ""
        }`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      await writeHeads(
        [...heads, ...previousHeads.filter((p) => !heads.some((h) => h.id === p.id))],
        `Copied ${previousHeads.length} charges from FY ${previousYear.year}`,
      );
      setOfferInterest(!!lastInterest);
    } catch (error) {
      console.error("Error copying demands:", error);
      alert(saveErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const setMemberAmount = (memberId: string, value: string) => {
    if (!form) return;
    const memberAmounts = { ...form.memberAmounts };
    if (value === "") delete memberAmounts[memberId];
    else memberAmounts[memberId] = value;
    setForm({ ...form, memberAmounts });
  };

  const fillVisible = () => {
    if (!form) return;
    const n = parseAmount(fillAmount);
    if (n === null || Number.isNaN(n)) {
      alert("Enter the amount to fill in");
      return;
    }
    const memberAmounts = { ...form.memberAmounts };
    visibleEditorMembers.forEach((m) => (memberAmounts[m.id] = String(n)));
    setForm({ ...form, memberAmounts });
  };

  const clearVisible = () => {
    if (!form) return;
    const memberAmounts = { ...form.memberAmounts };
    visibleEditorMembers.forEach((m) => delete memberAmounts[m.id]);
    setForm({ ...form, memberAmounts });
  };

  if (loading) {
    return (
      <div className="page">
        <PageLoader />
      </div>
    );
  }

  const describeAmounts = (head: DemandAmounts & Pick<DemandHead, "frequency">) => {
    const exceptions = Object.keys(head.memberAmounts).length;
    if (head.mode === "same") {
      return `Every flat · ${formatMoney(head.amount)} ${frequencyPer(head.frequency)}${
        exceptions
          ? ` · ${exceptions} flat${exceptions === 1 ? "" : "s"} different`
          : ""
      }`;
    }
    const charged = Object.values(head.memberAmounts).filter((v) => v > 0)
      .length;
    return `${charged} flat${charged === 1 ? "" : "s"} · own amount ${frequencyPer(head.frequency)}`;
  };

  /** Who pays how much; from when to when, for a charge that isn't the same all year. */
  const describeChargedTo = (head: DemandHead) => {
    const periods = chargePeriods(head, months);
    if (!periods.length || (periods.length === 1 && !head.firstMonth && !head.lastMonth)) return describeAmounts(head);
    return periods.map((p) => (
      <span key={p.from} className="block">
        <span className="font-semibold text-slate-900">
          {p.from === p.to ? monthText(p.from) : `${monthText(p.from)} to ${monthText(p.to)}`}:
        </span>{" "}
        {describeAmounts({ ...p, frequency: head.frequency })}
      </span>
    ));
  };

  /** A buyer without their own amount pays what the seller paid. */
  const sellerAmountHint = (member: DuesMember): string => {
    if (!form) return "";
    let seller = member.previousMemberId
      ? membersById.get(member.previousMemberId)
      : undefined;
    for (let depth = 0; seller && depth < 20; depth++) {
      const n = parseAmount(form.memberAmounts[seller.id] ?? "");
      if (n !== null && !Number.isNaN(n)) {
        return `Same as seller (${formatMoney(n)})`;
      }
      seller = seller.previousMemberId
        ? membersById.get(seller.previousMemberId)
        : undefined;
    }
    return "";
  };

  const totalPerYear = Object.values(headTotals).reduce(
    (sum, t) => sum + t.total,
    0,
  );

  const fyText = yearLabel ? `FY ${yearLabel}` : "this year";
  const flatsText = (n: number) => `${n} flat${n === 1 ? "" : "s"}`;
  const canCopy = !!previousYear && previousHeads.length > 0;

  const whenText = (head: DemandHead) =>
    `${frequencyLabel(head.frequency)}${
      head.frequency === "one-time" && head.dueDate
        ? ` · ${formatDate(head.dueDate)}`
        : ""
    }`;

  const editButton = (head: DemandHead) => canEdit && (
    <button
      type="button"
      onClick={() => openEditor(head)}
      className="btn btn-secondary btn-sm no-print"
    >
      <Icon name="edit" />
      Edit
    </button>
  );

  const deleteButton = (head: DemandHead, className = "") => canEdit && (
    <button
      type="button"
      onClick={() => handleDelete(head)}
      disabled={saving}
      className={`btn btn-danger-ghost btn-icon btn-sm no-print ${className}`}
      aria-label={`Delete ${head.name}`}
      title="Delete charge"
    >
      <Icon name="trash" />
    </button>
  );

  const radioCardClass = (checked: boolean) =>
    `flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors ${
      checked
        ? "border-blue-500 bg-blue-50"
        : "border-slate-200 hover:border-slate-300"
    }`;

  return (
    <div className="page">
      <PageHeader
        title="Charges & interest"
        description={`What each flat is charged in ${fyText} – maintenance, sinking fund, parking, one-time contributions – and the interest on late payment. All of it adds up in each member's account.`}
        actions={
          canEdit ? (
            <button
              type="button"
              onClick={() => openEditor()}
              className="btn btn-primary"
            >
              <Icon name="plus" />
              Add a charge
            </button>
          ) : undefined
        }
      />

      <div className="space-y-6">
        {notSavedYet && (
          <Alert tone="info">
            Your earlier maintenance setting is shown below as
            &quot;Maintenance&quot;. It is saved as a charge the next time you
            add, edit or delete a charge.
          </Alert>
        )}

        {/* Demand list */}
        <Section
          title={`Charges for ${fyText}`}
          description="Charge every flat the same amount, or give each flat its own amount. Every payment reduces what the member owes."
          flush
        >
          {heads.length === 0 ? (
            <EmptyState
              icon="receipt"
              title="No charges for this year yet"
              description={
                canCopy
                  ? `Add what flats pay this year, for example monthly maintenance, or copy the charges of FY ${previousYear?.year} with the same amounts.`
                  : "Add what flats pay this year, for example monthly maintenance."
              }
              action={
                canEdit && <div className="flex flex-wrap justify-center gap-2">
                  {canCopy && (
                    <button
                      type="button"
                      onClick={handleCopyFromPrevious}
                      disabled={saving}
                      className="btn btn-primary"
                      title={`Copy the charges of FY ${previousYear?.year}`}
                    >
                      <Icon name="file" />
                      Copy from FY {previousYear?.year}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditor()}
                    className={canCopy ? "btn btn-secondary" : "btn btn-primary"}
                  >
                    <Icon name="plus" />
                    Add a charge
                  </button>
                </div>
              }
            />
          ) : (
            <>
              {/* Phones */}
              <ul className="divide-y divide-slate-100 md:hidden">
                {heads.map((head) => (
                  <li
                    key={head.id}
                    className={`p-4 ${form?.id === head.id ? "bg-blue-50" : ""}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <p className="font-semibold text-slate-900">
                        {head.name}
                      </p>
                      <p className="tabular shrink-0 text-right font-semibold text-slate-900">
                        {formatMoney(headTotals[head.id]?.total || 0)}
                        <span className="block text-xs font-normal text-slate-500">
                          {flatsText(headTotals[head.id]?.flats || 0)} · year
                        </span>
                      </p>
                    </div>
                    <p className="mt-1 text-sm text-slate-600">
                      {whenText(head)}
                    </p>
                    <p className="text-sm text-slate-600">
                      {describeChargedTo(head)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Received under {head.incomeHead}
                    </p>
                    <div className="mt-3 flex items-center gap-2">
                      {editButton(head)}
                      {deleteButton(head, "ml-auto")}
                    </div>
                  </li>
                ))}
                <li className="flex items-center justify-between gap-3 bg-slate-50 p-4 text-sm font-bold text-slate-900">
                  <span>Total charges for the year</span>
                  <span className="tabular">{formatMoney(totalPerYear)}</span>
                </li>
              </ul>

              {/* Tablets and up */}
              <div className="hidden overflow-x-auto md:block">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Purpose</th>
                      <th>Frequency</th>
                      <th>Charged to</th>
                      <th>Received under</th>
                      <th className="num">Total for year</th>
                      <th>
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {heads.map((head) => (
                      <tr
                        key={head.id}
                        className={form?.id === head.id ? "bg-blue-50" : ""}
                      >
                        <td className="font-semibold text-slate-900">
                          {head.name}
                        </td>
                        <td className="whitespace-nowrap text-slate-700">
                          {whenText(head)}
                        </td>
                        <td className="text-slate-700">
                          {describeChargedTo(head)}
                        </td>
                        <td className="text-slate-700">{head.incomeHead}</td>
                        <td className="num">
                          <span className="font-semibold text-slate-900">
                            {formatMoney(headTotals[head.id]?.total || 0)}
                          </span>
                          <span className="block text-xs text-slate-500">
                            {flatsText(headTotals[head.id]?.flats || 0)}
                          </span>
                        </td>
                        <td>
                          <div className="flex items-center justify-end gap-1">
                            {editButton(head)}
                            {deleteButton(head)}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td colSpan={4}>Total charges for the year</td>
                      <td className="num">{formatMoney(totalPerYear)}</td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
          )}
        </Section>

        {/* Editor */}
        {form && (
          <div ref={editorRef} className="scroll-mt-40">
            <Section
              title={form.id ? `Edit "${form.name}"` : "Add a charge"}
              description="Saved charges show up straight away in every member's account."
            >
              <div className="space-y-5">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field
                    label="Purpose"
                    htmlFor="demand-name"
                    required
                    hint={
                      form.customPaidVia ? undefined : (
                        <>
                          Members pay this under: <span className="font-medium text-slate-700">{form.incomeHead}</span>
                          {DUES_INCOME_TYPES.includes(form.incomeHead) ? " (usual)" : ""}. Change this only if the charge has
                          its own receipt head.{" "}
                          <button
                            type="button"
                            className="link"
                            onClick={() => setForm({ ...form, customPaidVia: true })}
                          >
                            Change
                          </button>
                        </>
                      )
                    }
                  >
                    <input
                      id="demand-name"
                      type="text"
                      list="demand-name-suggestions"
                      value={form.name}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          name: e.target.value,
                          // The income head follows the purpose until it's changed by hand.
                          incomeHead: form.customPaidVia ? form.incomeHead : paidViaForPurpose(e.target.value),
                        })
                      }
                      className="input"
                      placeholder="e.g. Sinking Fund"
                    />
                    <datalist id="demand-name-suggestions">
                      {DEMAND_NAME_SUGGESTIONS.map((n) => (
                        <option key={n} value={n} />
                      ))}
                    </datalist>
                  </Field>
                  <Field
                    label="Frequency"
                    htmlFor="demand-frequency"
                    required
                    hint={
                      savedHead && savedHead.frequency !== form.frequency
                        ? "This changes the whole year. To change it only from a month on, give this charge a last month and add a new one."
                        : form.frequency === "monthly" || form.frequency === "one-time"
                        ? undefined
                        : "One bill for the whole period. If members pay every month, choose Monthly and enter the amount for one month."
                    }
                  >
                    <select
                      id="demand-frequency"
                      value={form.frequency}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          frequency: e.target.value as DemandFrequency,
                          lastMonth: lastMonths(e.target.value as DemandFrequency).includes(form.lastMonth) ? form.lastMonth : "",
                        })
                      }
                      className="input"
                    >
                      {DEMAND_FREQUENCY_OPTIONS.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  {form.frequency === "one-time" && (
                    <Field
                      label="Date of the charge"
                      required
                      hint={oneTimeHint(form)}
                    >
                      <DatePicker
                        value={form.dueDate}
                        onChange={(value) => setForm({ ...form, dueDate: value })}
                        className="w-full"
                      />
                    </Field>
                  )}
                  {form.customPaidVia && (
                  <Field
                    label="Members pay this under (receipt head)"
                    htmlFor="demand-income-head"
                    hint={
                      DUES_INCOME_TYPES.includes(form.incomeHead)
                        ? "Receipts entered under this head reduce the member's dues."
                        : "Receipts under this head reduce the dues only of the flats charged here, up to this charge."
                    }
                  >
                    <select
                      id="demand-income-head"
                      value={form.incomeHead}
                      onChange={(e) =>
                        setForm({ ...form, incomeHead: e.target.value })
                      }
                      className="input"
                    >
                      {paidViaOptions.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                  )}
                </div>

                <fieldset>
                  <legend className="label">Who is charged</legend>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className={radioCardClass(form.mode === "same")}>
                      <input
                        type="radio"
                        name="demand-mode"
                        className="mt-0.5 h-4 w-4 accent-blue-600"
                        checked={form.mode === "same"}
                        onChange={() => setForm({ ...form, mode: "same" })}
                      />
                      <span>
                        <span className="block font-semibold text-slate-900">
                          Same amount for every flat
                        </span>
                        <span className="mt-0.5 block text-slate-600">
                          You can still change it for some flats below (0 =
                          exempt).
                        </span>
                      </span>
                    </label>
                    <label className={radioCardClass(form.mode === "per-member")}>
                      <input
                        type="radio"
                        name="demand-mode"
                        className="mt-0.5 h-4 w-4 accent-blue-600"
                        checked={form.mode === "per-member"}
                        onChange={() => setForm({ ...form, mode: "per-member" })}
                      />
                      <span>
                        <span className="block font-semibold text-slate-900">
                          Different amount per flat, or only some flats
                        </span>
                        <span className="mt-0.5 block text-slate-600">
                          Only flats with an amount below are charged – one
                          member, a few, or each with its own amount.
                        </span>
                      </span>
                    </label>
                  </div>
                </fieldset>

                {form.mode === "same" && (
                  <div className="sm:max-w-xs">
                    <Field
                      label={`Amount for every flat (₹ ${frequencyPer(form.frequency)})`}
                      htmlFor="demand-amount"
                      required
                    >
                      <input
                        id="demand-amount"
                        type="number"
                        min="0"
                        step="0.01"
                        inputMode="decimal"
                        value={form.amount}
                        onChange={(e) =>
                          setForm({ ...form, amount: e.target.value })
                        }
                        className="input"
                        placeholder="e.g. 500"
                      />
                    </Field>
                  </div>
                )}

                {form.frequency !== "one-time" && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field label="First month" htmlFor="demand-first-month">
                      <select
                        id="demand-first-month"
                        className="input"
                        value={form.firstMonth}
                        onChange={(e) => setForm({ ...form, firstMonth: e.target.value })}
                      >
                        {months.map((m, i) => (
                          <option key={m} value={i === 0 ? "" : m}>
                            {monthText(m)}
                            {i === 0 ? " (the whole year)" : ""}
                          </option>
                        ))}
                      </select>
                    </Field>
                    {lastMonths(form.frequency).length > 0 && (
                      <Field
                        label="Last month"
                        htmlFor="demand-last-month"
                        hint={form.lastMonth ? `Not charged after ${monthText(form.lastMonth)}, and not copied to the next year.` : undefined}
                      >
                        <select
                          id="demand-last-month"
                          className="input"
                          value={form.lastMonth}
                          onChange={(e) => setForm({ ...form, lastMonth: e.target.value })}
                        >
                          <option value="">It goes on</option>
                          {lastMonths(form.frequency).map((m) => (
                            <option key={m} value={m}>
                              {monthText(m)}
                            </option>
                          ))}
                        </select>
                      </Field>
                    )}
                  </div>
                )}

                {/* Per-flat amounts */}
                <div className="overflow-hidden rounded-lg border border-slate-200">
                  <div className="space-y-3 border-b border-slate-200 bg-slate-50 p-3 sm:p-4">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {form.mode === "same"
                          ? "Different amount for some flats"
                          : "Amount for each flat"}
                      </p>
                      <p className="text-xs text-slate-500">
                        {form.mode === "same"
                          ? "Leave empty to use the common amount. Enter 0 to exempt a flat."
                          : "Leave empty and the flat is not charged."}
                      </p>
                    </div>
                    <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
                      <div className="relative w-full lg:max-w-xs">
                        <Icon
                          name="search"
                          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                        />
                        <input
                          type="text"
                          value={memberSearch}
                          onChange={(e) => setMemberSearch(e.target.value)}
                          className="input"
                          style={{ paddingLeft: "2.25rem" }}
                          placeholder="Search flat or name"
                          aria-label="Search flat or name"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
                        <div className="w-32">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            value={fillAmount}
                            onChange={(e) => setFillAmount(e.target.value)}
                            className="input"
                            placeholder="₹ amount"
                            aria-label="Amount to fill in"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={fillVisible}
                          className="btn btn-secondary"
                        >
                          Fill {memberSearch ? "shown" : "all"}
                        </button>
                        <button
                          type="button"
                          onClick={clearVisible}
                          className="btn btn-secondary"
                        >
                          Clear {memberSearch ? "shown" : "all"}
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="max-h-105 overflow-y-auto">
                    {visibleEditorMembers.length === 0 ? (
                      <p className="p-4 text-sm text-slate-500">
                        No members found.
                      </p>
                    ) : (
                      <ul className="divide-y divide-slate-100">
                        {visibleEditorMembers.map((m) => {
                          const value = form.memberAmounts[m.id] ?? "";
                          const inherited =
                            value === "" ? sellerAmountHint(m) : "";
                          const placeholder =
                            inherited ||
                            (form.mode === "same"
                              ? form.amount
                                ? `${formatMoney(parseFloat(form.amount) || 0)} (common)`
                                : "Common amount"
                              : "Not charged");
                          const period = membershipLabel(m);
                          const location = formatMemberLocation(m);
                          return (
                            <li
                              key={m.id}
                              className="flex items-start gap-3 px-3 py-2.5 sm:px-4"
                            >
                              <div className="min-w-0 flex-1 text-sm">
                                <p className="font-semibold text-slate-900">
                                  {location || "—"}
                                </p>
                                <p className="text-slate-700">{m.name}</p>
                                {period && (
                                  <p className="text-xs text-slate-500">
                                    {period}
                                  </p>
                                )}
                                {inherited && (
                                  <p className="text-xs text-blue-700">
                                    {inherited}
                                  </p>
                                )}
                              </div>
                              <div className="w-36 shrink-0 sm:w-56">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  inputMode="decimal"
                                  value={value}
                                  onChange={(e) =>
                                    setMemberAmount(m.id, e.target.value)
                                  }
                                  className={`input text-right ${
                                    value === "0" ? "ring-1 ring-amber-400" : ""
                                  }`}
                                  placeholder={placeholder}
                                  title={placeholder}
                                  aria-label={`Amount for ${
                                    location ? `${location} ` : ""
                                  }${m.name}`}
                                />
                                {value === "0" && (
                                  <span className="mt-1 block text-right text-xs font-semibold text-amber-700">
                                    Exempt
                                  </span>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>

                {when && when.choices.length > 0 && (when.changed || !!savedHead?.earlier) && (
                  <div className="rounded-lg border border-blue-200 bg-blue-50 p-4 sm:max-w-md">
                    <Field
                      label="From which month?"
                      htmlFor="demand-from"
                      required
                      hint={
                        when.from === null
                          ? "The months before keep the old amount."
                          : laterChanges.length > 0
                            ? `Only what you changed above is charged from ${monthText(when.from || months[0])}. The other amounts still change as before, from ${laterChanges.join(" and from ")}.`
                            : when.from === ""
                              ? "The amounts above are charged for every month of the year."
                              : `The old amount stays up to ${monthText(months[months.indexOf(when.from) - 1])}. The amounts above are charged from ${monthText(when.from)}.`
                      }
                    >
                      <select
                        id="demand-from"
                        className="input"
                        value={when.from ?? "choose"}
                        onChange={(e) => setForm({ ...form, from: e.target.value === "choose" ? null : e.target.value })}
                      >
                        {when.from === null && <option value="choose">Choose…</option>}
                        <option value="">From the beginning of the year</option>
                        {when.choices.map((m) => (
                          <option key={m} value={m}>
                            {monthText(m)}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                )}
                {lastBilled && changedFrom && changedFrom <= lastBilled && (
                  <Alert tone="warning">
                    Bills up to {monthText(lastBilled)} have been issued. This also changes months that were billed: issue those bills again
                    and tell the members.
                  </Alert>
                )}

                {editorPreview && (
                  <Alert tone="info">
                    This charge comes to{" "}
                    <span className="font-semibold">
                      {formatMoney(editorPreview.total)}
                    </span>{" "}
                    in FY {yearLabel}, from{" "}
                    <span className="font-semibold">{editorPreview.flats}</span>{" "}
                    flat{editorPreview.flats === 1 ? "" : "s"}
                    {form.frequency !== "one-time"
                      ? " (owners who joined or left mid-year pay only their months)"
                      : ""}
                    .
                  </Alert>
                )}

                <div className="flex flex-col-reverse gap-2 border-t border-slate-200 pt-4 sm:flex-row sm:justify-end">
                  <button
                    type="button"
                    onClick={() => setForm(null)}
                    className="btn btn-secondary"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSave}
                    disabled={saving}
                    className="btn btn-primary"
                  >
                    {saving ? "Saving…" : "Save charge"}
                  </button>
                </div>
              </div>
            </Section>
          </div>
        )}

        {/* Charges per flat */}
        {heads.length > 0 && (
          <Section
            className="print-wide"
            title="Charges per flat"
            description={`Each member's amount per bill, and what it adds up to for ${fyText}.`}
            flush
          >
            <div className="overflow-x-auto print:overflow-visible">
              <table className="table print:text-xs print:[&_td]:px-1.5! print:[&_th]:px-1.5!">
                <thead>
                  <tr>
                    <th>Flat</th>
                    <th>Member</th>
                    {heads.map((h) => (
                      <th key={h.id} className="num print:whitespace-normal!">
                        {h.name}
                        <span className="block text-xs font-normal normal-case tracking-normal">
                          {frequencyPer(h.frequency)}
                          {h.firstMonth ? `, from ${monthText(h.firstMonth)}` : ""}
                          {h.lastMonth ? `, till ${monthText(h.lastMonth)}` : ""}
                        </span>
                      </th>
                    ))}
                    <th className="num">Year total</th>
                  </tr>
                </thead>
                <tbody>
                  {yearMembers.length === 0 && (
                    <tr>
                      <td
                        colSpan={heads.length + 3}
                        className="text-center text-slate-500"
                      >
                        No members for this year.
                      </td>
                    </tr>
                  )}
                  {yearMembers.map((m) => {
                    const s = statements.get(m.id);
                    const period = membershipLabel(m);
                    return (
                      <tr key={m.id}>
                        <td className="whitespace-nowrap font-semibold text-slate-900">
                          {formatMemberLocation(m) || "—"}
                        </td>
                        <td>
                          <span className="text-slate-900">{m.name}</span>
                          {period && (
                            <span className="block text-xs text-slate-500">
                              {period}
                            </span>
                          )}
                        </td>
                        {heads.map((h) => {
                          const c = s?.charges.find((x) => x.headId === h.id);
                          return (
                            <td key={h.id} className="num">
                              {c && c.amount > 0 ? (
                                <span
                                  className={
                                    c.source === "member" ||
                                    c.source === "inherited"
                                      ? "font-semibold text-blue-700"
                                      : "text-slate-800"
                                  }
                                  title={
                                    c.source === "inherited"
                                      ? "Same as the seller of this flat"
                                      : c.source === "member"
                                        ? "Set for this flat"
                                        : "Common amount"
                                  }
                                >
                                  {formatMoney(c.amount)}
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                              {c?.earlier?.map((e, i, all) =>
                                e.amount !== (all[i + 1]?.amount ?? c.amount) ? (
                                  <span key={e.until} className="block text-xs text-slate-500">
                                    {formatMoney(e.amount)} till {monthText(e.until)}
                                  </span>
                                ) : null,
                              )}
                            </td>
                          );
                        })}
                        <td className="num font-semibold text-slate-900">
                          {formatMoney(s?.demandTotal || 0)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="print:table-row-group">
                  <tr>
                    <td colSpan={2}>Total</td>
                    {heads.map((h) => (
                      <td key={h.id} className="num">
                        {formatMoney(headTotals[h.id]?.total || 0)}
                      </td>
                    ))}
                    <td className="num">{formatMoney(totalPerYear)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="border-t border-slate-200 px-4 py-3 text-xs text-slate-500 sm:px-5">
              Amounts in{" "}
              <span className="font-semibold text-blue-700">blue</span> are set
              for that flat (or taken over from the seller of the flat); the
              others are the common amount. Year totals count only the months
              each owner held the flat.
            </p>
          </Section>
        )}

        <InterestSettingsCard key={chargesSaved} societyId={societyId} yearId={yearId} offerLastYear={offerInterest} />
      </div>
    </div>
  );
}
