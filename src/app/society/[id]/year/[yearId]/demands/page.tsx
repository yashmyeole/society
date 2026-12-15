"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { useRouter, useParams } from "next/navigation";
import { signOut } from "firebase/auth";
import { ref, get, push, update } from "firebase/database";
import { auth, db } from "@/lib/firebase";
import { useAuth } from "@/context/AuthContext";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { HeaderActions } from "@/components/HeaderActions";
import { DatePicker } from "@/components/DatePicker";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { incomeTypeOptions } from "@/lib/transactionHeads";
import {
  type DemandFrequency,
  type DemandHead,
  type DemandMode,
  type DuesMember,
  type MemberDuesRecord,
  DEFAULT_PAID_VIA,
  DEMAND_FREQUENCY_OPTIONS,
  DEMAND_NAME_SUGGESTIONS,
  buildYearStatements,
  demandHeadRecord,
  findPreviousYear,
  formatMemberLocation,
  frequencyLabel,
  frequencyPer,
  getFinancialYearRange,
  getFinancialYearStart,
  isMemberActiveInYear,
  membershipLabel,
  normaliseDemands,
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
  memberAmounts: Record<string, string>;
}

const money = (n: number) => `₹${n.toFixed(2)}`;

const paidViaOptions = incomeTypeOptions.filter((o) => o.value !== "Contra");

const parseAmount = (value: string): number | null => {
  if (value.trim() === "") return null;
  const n = parseFloat(value);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};

export default function DemandsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const [society, setSociety] = useState<Society | null>(null);
  const [year, setYear] = useState<FinancialYearRecord | null>(null);
  const [societyYears, setSocietyYears] = useState<FinancialYearEntry[]>([]);
  const [members, setMembers] = useState<DuesMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<DemandForm | null>(null);
  const [memberSearch, setMemberSearch] = useState("");
  const [fillAmount, setFillAmount] = useState("");
  const editorRef = useRef<HTMLDivElement>(null);
  const { user } = useAuth();
  const router = useRouter();

  useEffect(() => {
    fetchData();
  }, [user, societyId, yearId]);

  const fetchData = async () => {
    if (!user || !societyId || !yearId) return;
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

      const membersSnapshot = await get(ref(db, "members"));
      const membersData: DuesMember[] = [];
      if (membersSnapshot.exists()) {
        const allMembers = membersSnapshot.val() as Record<
          string,
          MemberRecord
        >;
        Object.entries(allMembers).forEach(([key, value]) => {
          if (value.societyId === societyId && value.userId === user.uid) {
            membersData.push({
              id: key,
              name: value.name || "",
              wing: value.wing || "",
              flatNumber: value.flatNumber || "",
              joinDate: value.joinDate ?? null,
              exitDate: value.exitDate ?? null,
              previousMemberId: value.previousMemberId ?? null,
              nextMemberId: value.nextMemberId ?? null,
              transferBalance: value.transferBalance ?? null,
            });
          }
        });
      }
      setMembers(orderMembersByFlat(membersData));

      try {
        const yearsSnapshot = await get(ref(db, "financialYears"));
        const years: FinancialYearEntry[] = [];
        if (yearsSnapshot.exists()) {
          const allYears = yearsSnapshot.val() as Record<
            string,
            FinancialYearRecord
          >;
          Object.entries(allYears).forEach(([key, value]) => {
            if (value.societyId === societyId && value.userId === user.uid) {
              years.push({ ...value, id: key });
            }
          });
        }
        setSocietyYears(years);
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

  const previousYear = useMemo(
    () =>
      findPreviousYear(societyYears, {
        id: yearId,
        year: yearLabel,
        createdAt: year?.createdAt,
      }),
    [societyYears, yearId, yearLabel, year],
  );
  const previousHeads = useMemo(
    () =>
      normaliseDemands(previousYear).filter((h) => h.frequency !== "one-time"),
    [previousYear],
  );

  // ---------------------------------------------------------------------
  // Editor
  // ---------------------------------------------------------------------

  const openEditor = (head?: DemandHead) => {
    const fyStart = getFinancialYearStart(yearLabel);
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
            memberAmounts: Object.fromEntries(
              Object.entries(head.memberAmounts).map(([id, v]) => [
                id,
                String(v),
              ]),
            ),
          }
        : {
            id: null,
            name: heads.length === 0 ? "Maintenance" : "",
            frequency: "monthly",
            mode: "same",
            amount: "",
            dueDate: fyStart ? formatDate(fyStart) : "",
            incomeHead: DEFAULT_PAID_VIA,
            memberAmounts: {},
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

  const formToHead = (f: DemandForm): DemandHead | string => {
    const name = f.name.trim();
    if (!name) return "Please enter the purpose of the demand.";
    if (
      heads.some(
        (h) => h.id !== f.id && h.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      return `A demand called "${name}" already exists for this year.`;
    }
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
      if (dueDate === null) return "Please enter the date of the one-time demand.";
      const range = getFinancialYearRange(yearLabel);
      if (range && (dueDate < range.start || dueDate >= range.end)) {
        return `The date of the one-time demand must be within FY ${yearLabel}.`;
      }
    }
    const existing = heads.find((h) => h.id === f.id);
    return {
      id: f.id || "",
      name,
      frequency: f.frequency,
      mode: f.mode,
      amount: amount || 0,
      memberAmounts,
      dueDate,
      incomeHead: f.incomeHead || DEFAULT_PAID_VIA,
      order:
        existing?.order ??
        heads.reduce((max, h) => Math.max(max, h.order), -1) + 1,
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

  const writeHeads = async (next: DemandHead[]) => {
    const record: Record<string, ReturnType<typeof demandHeadRecord>> = {};
    next.forEach((h) => (record[h.id] = demandHeadRecord(h)));
    // Writing `demands` replaces the old single maintenance setting.
    await update(ref(db, `financialYears/${yearId}`), {
      demands: next.length > 0 ? record : null,
      maintenance: null,
    });
    setYear((prev) =>
      prev
        ? {
            ...prev,
            demands: next.length > 0 ? record : undefined,
            maintenance: undefined,
          }
        : prev,
    );
  };

  const handleSave = async () => {
    if (!form) return;
    const head = formToHead(form);
    if (typeof head === "string") {
      alert(head);
      return;
    }
    if (!head.id) {
      head.id =
        push(ref(db, `financialYears/${yearId}/demands`)).key ||
        `d${Date.now()}`;
    }
    setSaving(true);
    try {
      const next = heads.some((h) => h.id === head.id)
        ? heads.map((h) => (h.id === head.id ? head : h))
        : [...heads, head];
      await writeHeads(next);
      setForm(null);
    } catch (error) {
      console.error("Error saving demand:", error);
      alert("Error saving demand");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (head: DemandHead) => {
    if (
      !window.confirm(
        `Delete the demand "${head.name}" for FY ${yearLabel}? Member ledgers will no longer charge it.`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      await writeHeads(heads.filter((h) => h.id !== head.id));
      if (form?.id === head.id) setForm(null);
    } catch (error) {
      console.error("Error deleting demand:", error);
      alert("Error deleting demand");
    } finally {
      setSaving(false);
    }
  };

  const handleCopyFromPrevious = async () => {
    if (!previousYear || previousHeads.length === 0) return;
    if (
      !window.confirm(
        `Copy ${previousHeads.length} recurring demand${
          previousHeads.length === 1 ? "" : "s"
        } (${previousHeads.map((h) => h.name).join(", ")}) from FY ${previousYear.year}, with the same amounts?`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      await writeHeads([...heads, ...previousHeads.filter((p) => !heads.some((h) => h.id === p.id))]);
    } catch (error) {
      console.error("Error copying demands:", error);
      alert("Error copying demands");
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
      <ProtectedRoute>
        <div className="min-h-screen bg-gray-100 flex items-center justify-center">
          <p className="text-lg font-semibold text-gray-700">Loading...</p>
        </div>
      </ProtectedRoute>
    );
  }

  const describeChargedTo = (head: DemandHead) => {
    const exceptions = Object.keys(head.memberAmounts).length;
    if (head.mode === "same") {
      return `Every flat · ${money(head.amount)} ${frequencyPer(head.frequency)}${
        exceptions
          ? ` · ${exceptions} flat${exceptions === 1 ? "" : "s"} different`
          : ""
      }`;
    }
    const charged = Object.values(head.memberAmounts).filter((v) => v > 0)
      .length;
    return `${charged} flat${charged === 1 ? "" : "s"} · own amount ${frequencyPer(head.frequency)}`;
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
        return `Same as seller (${money(n)})`;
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

  return (
    <ProtectedRoute>
      <div className="app-shell">
        <nav className="app-header sticky top-0 z-30 p-4">
          <div className="container mx-auto flex justify-between items-center gap-3 flex-wrap">
            <div>
              <button
                onClick={() => router.back()}
                className="text-blue-600 hover:text-blue-700 mb-1"
              >
                ← Back
              </button>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
                Demands
              </h1>
              <p className="text-gray-600 text-sm">
                {society?.name} · FY {yearLabel}
              </p>
            </div>
            <HeaderActions
              onLogout={async () => {
                await signOut(auth);
                router.push("/");
              }}
              actions={[
                {
                  id: "ledger",
                  label: "Ledger",
                  onClick: () =>
                    router.push(`/society/${societyId}/year/${yearId}/ledger`),
                  variant: "primary",
                },
              ]}
            />
          </div>
        </nav>

        <main className="container mx-auto p-6 max-w-6xl">
          {/* Demand heads */}
          <div className="surface-card p-4 sm:p-6 mb-6">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
              <div>
                <h2 className="text-xl font-bold text-gray-900">
                  What members are charged in FY {yearLabel}
                </h2>
                <p className="text-sm text-gray-600">
                  Add a demand for each purpose. Charge every flat the same
                  amount, or give each flat its own amount. All demands add up
                  in the member&apos;s ledger and every payment reduces it.
                </p>
              </div>
              <button
                onClick={() => openEditor()}
                className="px-4 py-2 btn-primary text-white rounded-md font-semibold text-sm"
              >
                + Add Demand
              </button>
            </div>

            {notSavedYet && (
              <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 mb-4">
                Your earlier maintenance setting is shown below as
                &quot;Maintenance&quot;. It is saved as a demand the next time
                you add, edit or delete a demand.
              </p>
            )}

            {heads.length === 0 ? (
              <div className="rounded-lg border border-dashed border-gray-300 p-6 text-center">
                <p className="text-gray-600 mb-3">
                  No demands for this year yet.
                </p>
                {previousYear && previousHeads.length > 0 && (
                  <button
                    onClick={handleCopyFromPrevious}
                    disabled={saving}
                    className="px-4 py-2 btn-neutral rounded-md font-medium text-sm disabled:opacity-50"
                  >
                    Copy recurring demands from FY {previousYear.year}
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-175 text-sm">
                  <thead className="bg-gray-100 border-b border-gray-200">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold text-gray-900">
                        Purpose
                      </th>
                      <th className="px-3 py-2 text-left font-semibold text-gray-900">
                        Frequency
                      </th>
                      <th className="px-3 py-2 text-left font-semibold text-gray-900">
                        Charged to
                      </th>
                      <th className="px-3 py-2 text-left font-semibold text-gray-900">
                        Paid via
                      </th>
                      <th className="px-3 py-2 text-right font-semibold text-gray-900">
                        Total for year
                      </th>
                      <th className="px-3 py-2"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {heads.map((head) => (
                      <tr
                        key={head.id}
                        className={`border-b border-gray-200 ${
                          form?.id === head.id ? "bg-blue-50" : ""
                        }`}
                      >
                        <td className="px-3 py-3 font-semibold text-gray-900">
                          {head.name}
                        </td>
                        <td className="px-3 py-3 text-gray-700">
                          {frequencyLabel(head.frequency)}
                          {head.frequency === "one-time" && head.dueDate
                            ? ` · ${formatDate(head.dueDate)}`
                            : ""}
                        </td>
                        <td className="px-3 py-3 text-gray-700">
                          {describeChargedTo(head)}
                        </td>
                        <td className="px-3 py-3 text-gray-700">
                          {head.incomeHead}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold text-gray-900 whitespace-nowrap">
                          {money(headTotals[head.id]?.total || 0)}
                          <span className="block text-xs font-normal text-gray-500">
                            {headTotals[head.id]?.flats || 0} flat
                            {headTotals[head.id]?.flats === 1 ? "" : "s"}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right whitespace-nowrap">
                          <button
                            onClick={() => openEditor(head)}
                            className="px-3 py-1 bg-blue-600 text-white rounded-md hover:bg-blue-700 text-xs mr-2"
                          >
                            Edit
                          </button>
                          <button
                            onClick={() => handleDelete(head)}
                            disabled={saving}
                            className="px-3 py-1 bg-red-600 text-white rounded-md hover:bg-red-700 text-xs disabled:opacity-50"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-gray-50 border-t-2 border-gray-200 font-bold">
                    <tr>
                      <td className="px-3 py-2" colSpan={4}>
                        Total demand for the year
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {money(totalPerYear)}
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>

          {/* Editor */}
          <div ref={editorRef}>
            {form && (
              <div className="surface-card p-4 sm:p-6 mb-6 ring-2 ring-blue-200">
                <h3 className="text-lg font-bold text-gray-900 mb-4">
                  {form.id ? `Edit "${form.name}"` : "Add Demand"}
                </h3>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">
                      Purpose *
                    </label>
                    <input
                      type="text"
                      list="demand-name-suggestions"
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="e.g. Sinking Fund"
                    />
                    <datalist id="demand-name-suggestions">
                      {DEMAND_NAME_SUGGESTIONS.map((n) => (
                        <option key={n} value={n} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">
                      Frequency *
                    </label>
                    <select
                      value={form.frequency}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          frequency: e.target.value as DemandFrequency,
                        })
                      }
                      className="w-full px-3 py-2 border border-gray-300 rounded-md"
                    >
                      {DEMAND_FREQUENCY_OPTIONS.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  {form.frequency === "one-time" && (
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">
                        Demand date *
                      </label>
                      <DatePicker
                        value={form.dueDate}
                        onChange={(value) => setForm({ ...form, dueDate: value })}
                        className="w-full"
                      />
                      <p className="text-xs text-gray-500 mt-1">
                        Charged to whoever owns the flat on this date.
                      </p>
                    </div>
                  )}
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">
                      Paid via (income head)
                    </label>
                    <select
                      value={form.incomeHead}
                      onChange={(e) =>
                        setForm({ ...form, incomeHead: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-gray-300 rounded-md"
                    >
                      {paidViaOptions.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-gray-500 mt-1">
                      Receipts entered under this head reduce the member&apos;s
                      dues.
                    </p>
                  </div>
                </div>

                <fieldset className="mb-4">
                  <legend className="block text-sm font-semibold text-gray-700 mb-2">
                    Who is charged
                  </legend>
                  <div className="flex flex-col sm:flex-row gap-3">
                    <label
                      className={`flex-1 flex items-start gap-2 rounded-lg border p-3 text-sm cursor-pointer ${
                        form.mode === "same"
                          ? "border-blue-400 bg-blue-50"
                          : "border-gray-200"
                      }`}
                    >
                      <input
                        type="radio"
                        className="mt-1"
                        checked={form.mode === "same"}
                        onChange={() => setForm({ ...form, mode: "same" })}
                      />
                      <span>
                        <span className="font-semibold">
                          Same amount for every flat
                        </span>
                        <span className="block text-gray-600">
                          Optionally change it for some flats below (0 =
                          exempt).
                        </span>
                      </span>
                    </label>
                    <label
                      className={`flex-1 flex items-start gap-2 rounded-lg border p-3 text-sm cursor-pointer ${
                        form.mode === "per-member"
                          ? "border-blue-400 bg-blue-50"
                          : "border-gray-200"
                      }`}
                    >
                      <input
                        type="radio"
                        className="mt-1"
                        checked={form.mode === "per-member"}
                        onChange={() => setForm({ ...form, mode: "per-member" })}
                      />
                      <span>
                        <span className="font-semibold">
                          Different amount per flat / selected flats
                        </span>
                        <span className="block text-gray-600">
                          Only flats with an amount below are charged — one
                          member, a few, or each with its own amount.
                        </span>
                      </span>
                    </label>
                  </div>
                </fieldset>

                {form.mode === "same" && (
                  <div className="mb-4 sm:w-1/2">
                    <label className="block text-sm font-semibold text-gray-700 mb-1">
                      Amount for every flat (₹ {frequencyPer(form.frequency)}) *
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={form.amount}
                      onChange={(e) => setForm({ ...form, amount: e.target.value })}
                      className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                      placeholder="e.g. 500"
                    />
                  </div>
                )}

                {/* Per-member amounts */}
                <div className="rounded-lg border border-gray-200 mb-4">
                  <div className="flex flex-col lg:flex-row lg:items-center gap-2 p-3 border-b border-gray-200 bg-slate-50">
                    <p className="text-sm font-semibold text-gray-700 flex-1">
                      {form.mode === "same"
                        ? "Different amount for some flats (leave empty to use the common amount)"
                        : "Amount for each flat (leave empty = not charged)"}
                    </p>
                    <input
                      type="text"
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      className="px-3 py-1.5 border border-gray-300 rounded-md text-sm lg:w-56"
                      placeholder="Search flat or name..."
                    />
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={fillAmount}
                        onChange={(e) => setFillAmount(e.target.value)}
                        className="w-28 px-3 py-1.5 border border-gray-300 rounded-md text-sm"
                        placeholder="₹ amount"
                      />
                      <button
                        type="button"
                        onClick={fillVisible}
                        className="px-3 py-1.5 btn-neutral rounded-md text-xs font-semibold whitespace-nowrap"
                      >
                        Fill {memberSearch ? "shown" : "all"}
                      </button>
                      <button
                        type="button"
                        onClick={clearVisible}
                        className="px-3 py-1.5 btn-neutral rounded-md text-xs font-semibold whitespace-nowrap"
                      >
                        Clear {memberSearch ? "shown" : "all"}
                      </button>
                    </div>
                  </div>
                  <div className="max-h-105 overflow-y-auto">
                    {visibleEditorMembers.length === 0 ? (
                      <p className="p-4 text-sm text-gray-500">
                        No members found.
                      </p>
                    ) : (
                      <table className="w-full text-sm">
                        <tbody>
                          {visibleEditorMembers.map((m) => {
                            const value = form.memberAmounts[m.id] ?? "";
                            const inherited = value === "" ? sellerAmountHint(m) : "";
                            const placeholder =
                              inherited ||
                              (form.mode === "same"
                                ? form.amount
                                  ? `${money(parseFloat(form.amount) || 0)} (common)`
                                  : "Common amount"
                                : "Not charged");
                            const period = membershipLabel(m);
                            return (
                              <tr key={m.id} className="border-b border-gray-100">
                                <td className="px-3 py-2 text-gray-600 whitespace-nowrap w-28">
                                  {formatMemberLocation(m) || "—"}
                                </td>
                                <td className="px-3 py-2">
                                  <span className="font-medium text-gray-900">
                                    {m.name}
                                  </span>
                                  {period && (
                                    <span className="block text-xs text-gray-500">
                                      {period}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2 w-56">
                                  <input
                                    type="number"
                                    min="0"
                                    step="0.01"
                                    value={value}
                                    onChange={(e) =>
                                      setMemberAmount(m.id, e.target.value)
                                    }
                                    className={`w-full px-3 py-1.5 border rounded-md text-right ${
                                      value === "0"
                                        ? "border-amber-300"
                                        : "border-gray-300"
                                    }`}
                                    placeholder={placeholder}
                                  />
                                  {value === "0" && (
                                    <span className="block text-xs text-amber-700 text-right">
                                      Exempt
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>

                {editorPreview && (
                  <p className="text-sm text-gray-700 mb-4">
                    This demand charges{" "}
                    <span className="font-semibold">{editorPreview.flats}</span>{" "}
                    flat{editorPreview.flats === 1 ? "" : "s"} a total of{" "}
                    <span className="font-semibold">
                      {money(editorPreview.total)}
                    </span>{" "}
                    in FY {yearLabel}
                    {form.frequency !== "one-time"
                      ? " (owners who joined or left mid-year pay only their months)"
                      : ""}
                    .
                  </p>
                )}

                <div className="flex gap-2">
                  <button
                    onClick={handleSave}
                    disabled={saving}
                    className="px-5 py-2 btn-success text-white rounded-md font-semibold text-sm disabled:opacity-50"
                  >
                    {saving ? "Saving..." : "Save Demand"}
                  </button>
                  <button
                    onClick={() => setForm(null)}
                    className="px-5 py-2 btn-neutral rounded-md font-semibold text-sm"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Demand per flat */}
          {heads.length > 0 && (
            <div className="surface-card overflow-hidden mb-6">
              <div className="p-4 sm:p-6 border-b border-gray-200">
                <h3 className="text-xl font-bold text-gray-900">
                  Demand per flat
                </h3>
                <p className="text-sm text-gray-600">
                  Each member&apos;s amount per bill, and what that adds up to
                  for FY {yearLabel}.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-175 text-sm">
                  <thead className="bg-gray-100 border-b border-gray-200">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold text-gray-900">
                        Flat
                      </th>
                      <th className="px-3 py-2 text-left font-semibold text-gray-900">
                        Member
                      </th>
                      {heads.map((h) => (
                        <th
                          key={h.id}
                          className="px-3 py-2 text-right font-semibold text-gray-900"
                        >
                          {h.name}
                          <span className="block text-xs font-normal text-gray-500">
                            {frequencyPer(h.frequency)}
                          </span>
                        </th>
                      ))}
                      <th className="px-3 py-2 text-right font-semibold text-gray-900">
                        Year total
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {yearMembers.map((m) => {
                      const s = statements.get(m.id);
                      const period = membershipLabel(m);
                      return (
                        <tr key={m.id} className="border-b border-gray-100">
                          <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                            {formatMemberLocation(m) || "—"}
                          </td>
                          <td className="px-3 py-2">
                            <span className="font-medium text-gray-900">
                              {m.name}
                            </span>
                            {period && (
                              <span className="block text-xs text-gray-500">
                                {period}
                              </span>
                            )}
                          </td>
                          {heads.map((h) => {
                            const c = s?.charges.find((x) => x.headId === h.id);
                            return (
                              <td
                                key={h.id}
                                className="px-3 py-2 text-right whitespace-nowrap"
                              >
                                {c && c.amount > 0 ? (
                                  <span
                                    className={
                                      c.source === "member" ||
                                      c.source === "inherited"
                                        ? "font-semibold text-blue-700"
                                        : "text-gray-800"
                                    }
                                    title={
                                      c.source === "inherited"
                                        ? "Same as the seller of this flat"
                                        : c.source === "member"
                                          ? "Set for this flat"
                                          : "Common amount"
                                    }
                                  >
                                    {money(c.amount)}
                                  </span>
                                ) : (
                                  <span className="text-gray-400">—</span>
                                )}
                              </td>
                            );
                          })}
                          <td className="px-3 py-2 text-right font-semibold whitespace-nowrap">
                            {money(s?.demandTotal || 0)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-gray-50 border-t-2 border-gray-200 font-bold">
                    <tr>
                      <td className="px-3 py-2" colSpan={2}>
                        TOTAL
                      </td>
                      {heads.map((h) => (
                        <td key={h.id} className="px-3 py-2 text-right whitespace-nowrap">
                          {money(headTotals[h.id]?.total || 0)}
                        </td>
                      ))}
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {money(totalPerYear)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <p className="px-4 sm:px-6 py-3 text-xs text-gray-500">
                Blue amounts are set for that flat (or taken over from the
                seller of the flat); others are the common amount. Year totals
                count only the months each owner held the flat.
              </p>
            </div>
          )}

        </main>
      </div>
    </ProtectedRoute>
  );
}
