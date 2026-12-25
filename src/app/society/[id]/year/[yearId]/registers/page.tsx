"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { DatePicker } from "@/components/DatePicker";
import { DocumentHeader } from "@/components/DocumentHeader";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { Alert, EmptyState, Field, PageHeader, PageLoader } from "@/components/ui";
import { useYearAccess } from "@/context/SocietyAccess";
import { saveChanges, saveErrorMessage, under } from "@/lib/audit";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { formatAmount, formatMoney } from "@/lib/format";
import { lockedList } from "@/lib/lockedMembers";
import { formatMemberLocation, getFinancialYearRange } from "@/lib/memberDues";
import {
  CESSATION_REASONS,
  type MemberRegister,
  type Nominee,
  admissionOf,
  cessationReason,
  checkRegister,
  inRegisterOrder,
  isCurrent,
  memberNosToGive,
  overlappingShares,
  sharesHeld,
  sharesOfFlat,
  sharesPassedOn,
  sharesStillHeld,
  sharesText,
} from "@/lib/registers";
import { type ExcelTable, fileName } from "@/lib/tableExcel";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { chartFor, useAccounts } from "@/lib/useAccounts";
import { type YearMember, useYearData } from "@/lib/useYearData";

type View = "i" | "j" | "shares" | "nominations";
const VIEWS: Array<{ id: View; label: string; title: string }> = [
  { id: "i", label: "I register", title: "Register of members (Form I)" },
  { id: "j", label: "J register", title: "List of members (Form J)" },
  { id: "shares", label: "Share register", title: "Share register" },
  { id: "nominations", label: "Nominations", title: "Register of nominations" },
];

const d = (ms?: number | null) => (ms ? formatDate(ms) : "");
const nomineeText = (n: Nominee) =>
  `${n.name}${n.relation ? ` (${n.relation})` : ""}${n.share != null ? ` ${n.share}%` : ""}`;

type Form = {
  member: YearMember;
  memberNo: string;
  admissionDate: string;
  entranceFee: string;
  address: string;
  occupation: string;
  ageAtAdmission: string;
  shareCertificateNo: string;
  shareFrom: string;
  shareTo: string;
  shares: string;
  shareValue: string;
  shareIssuedOn: string;
  nominees: Array<{ name: string; relation: string; share: string; address: string }>;
  nominatedOn: string;
  nominationRecordedOn: string;
  cessationReason: string;
  remarks: string;
};

const num = (s: string) => (s.trim() === "" ? null : Number(s));

export default function RegistersPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const data = useYearData(societyId, yearId);
  const accounts = useAccounts(data);
  const chart = chartFor(data);
  const access = useYearAccess();
  /** Shown as when the year was locked: what is typed in goes into the registers of a later year. */
  const asLocked = !!lockedList(data.year);
  const canEditSociety = access.canEditSociety && !asLocked;
  const [now] = useState(() => Date.now());
  const [view, setView] = useState<View>("i");
  const [form, setForm] = useState<Form | null>(null);
  /** The form as it was opened. */
  const [opened, setOpened] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const range = getFinancialYearRange(data.year?.year);
  // Members and shares on the last day of the year; while it runs, as on today.
  const asOn = range ? Math.min(range.end - 1, Math.max(now, range.start)) : 0;

  const members = useMemo(() => inRegisterOrder(data.members), [data.members]);
  const current = members.filter((m) => isCurrent(m, asOn));
  const byId = new Map(members.map((m) => [m.id, m]));
  const gaps = {
    shares: current.filter((m) => !m.register?.shareCertificateNo).length,
    nomination: current.filter((m) => !(m.register?.nominees || []).some((n) => n.name)).length,
    admission: members.filter((m) => !admissionOf(m)).length,
  };
  const overlaps = overlappingShares(members);
  const toNumber = memberNosToGive(members);
  const numbered = toNumber.length < members.length;

  const open = (m: YearMember) => {
    const r = m.register || {};
    setError("");
    const filled: Form = {
      member: m,
      memberNo: r.memberNo ? String(r.memberNo) : "",
      admissionDate: d(admissionOf(m)),
      entranceFee: r.entranceFee != null ? String(r.entranceFee) : "",
      address: r.address || "",
      occupation: r.occupation || "",
      ageAtAdmission: r.ageAtAdmission != null ? String(r.ageAtAdmission) : "",
      shareCertificateNo: r.shareCertificateNo || "",
      shareFrom: r.shareFrom != null ? String(r.shareFrom) : "",
      shareTo: r.shareTo != null ? String(r.shareTo) : "",
      shares: r.shares != null ? String(r.shares) : "",
      shareValue: r.shareValue != null ? String(r.shareValue) : "",
      shareIssuedOn: d(r.shareIssuedOn),
      nominees: (r.nominees?.length ? r.nominees : [{ name: "" }]).map((n) => ({
        name: n.name || "",
        relation: n.relation || "",
        share: n.share != null ? String(n.share) : "",
        address: n.address || "",
      })),
      nominatedOn: d(r.nominatedOn),
      nominationRecordedOn: d(r.nominationRecordedOn),
      cessationReason: r.cessationReason || cessationReason(m),
      remarks: r.remarks || "",
    };
    setForm(filled);
    setOpened(JSON.stringify(filled));
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const dates: Record<string, number | null> = {};
    for (const [key, label] of [
      ["admissionDate", "date of admission"],
      ["shareIssuedOn", "date the certificate was issued"],
      ["nominatedOn", "date of nomination"],
      ["nominationRecordedOn", "date the committee recorded it"],
    ] as const) {
      const text = form[key].trim();
      const value = text ? parseDDMMYYYY(text) : null;
      if (text && value === null) {
        setError(`Write the ${label} as dd/mm/yyyy.`);
        return;
      }
      dates[key] = value;
    }
    const nominees: Nominee[] = form.nominees
      .filter((n) => n.name.trim())
      .map((n) => ({ name: n.name.trim(), relation: n.relation.trim(), share: num(n.share), address: n.address.trim() }));
    const memberNo = num(form.memberNo);
    const sameNo = memberNo && members.find((m) => m.id !== form.member.id && m.register?.memberNo === memberNo);
    if (sameNo) {
      setError(`Membership no. ${memberNo} is ${sameNo.name}'s.`);
      return;
    }
    const record: MemberRegister = {
      memberNo,
      // The day the flat was taken over needs no copy: it follows the date in Members.
      admissionDate: dates.admissionDate === (form.member.joinDate ?? null) ? null : dates.admissionDate,
      entranceFee: num(form.entranceFee),
      address: form.address.trim(),
      occupation: form.occupation.trim(),
      ageAtAdmission: num(form.ageAtAdmission),
      shareCertificateNo: form.shareCertificateNo.trim(),
      shareFrom: num(form.shareFrom),
      shareTo: num(form.shareTo),
      shares: num(form.shares),
      shareValue: num(form.shareValue),
      shareIssuedOn: dates.shareIssuedOn,
      nominees,
      nominatedOn: dates.nominatedOn,
      nominationRecordedOn: dates.nominationRecordedOn,
      cessationReason: form.member.exitDate ? form.cessationReason : "",
      remarks: form.remarks.trim(),
    };
    const problem = checkRegister(record);
    if (problem) {
      setError(problem);
      return;
    }
    // The price of one share typed where the total belongs
    const face = Number(chart.capital?.shareValue) || sharesHeld(members.filter((m) => m.id !== form.member.id), asOn).face || 0;
    if (
      face &&
      record.shares &&
      record.shareValue &&
      Math.abs(record.shares * face - record.shareValue) > 0.004 &&
      !window.confirm(
        `${record.shares} shares of ${formatMoney(face)} make ${formatMoney(record.shares * face)}, but the total value typed is ${formatMoney(record.shareValue)}. Save it all the same?`,
      )
    )
      return;
    // Only what was changed: the rest may have been saved meanwhile on another computer.
    const old = (form.member.register || {}) as Record<string, unknown>;
    const same = (v: unknown) => JSON.stringify(v === "" || v === undefined || (Array.isArray(v) && !v.length) ? null : v);
    const changed = Object.fromEntries(Object.entries(record).filter(([key, value]) => same(value) !== same(old[key])));
    if (!Object.keys(changed).length) {
      setForm(null);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        under(`members/${form.member.id}/register`, changed),
        {
          societyId,
          yearId,
          action: "update",
          entity: "register",
          entityId: form.member.id,
          summary: `Changed register details of ${form.member.name}${formatMemberLocation(form.member) ? ` (${formatMemberLocation(form.member)})` : ""}`,
          before: Object.fromEntries(Object.keys(changed).map((key) => [key, old[key] ?? null])),
          after: changed,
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

  const giveNumbers = async () => {
    const list = toNumber.length === 1 ? "1 member" : `${toNumber.length} members`;
    if (
      !window.confirm(
        `Give ${list} the numbers ${toNumber[0].memberNo} to ${toNumber[toNumber.length - 1].memberNo}, in the order of this list? A number then stays with its member.\n\nDoes your paper register have its own numbers? Then press Cancel and type them with the edit button of each member.`,
      )
    )
      return;
    setBusy(true);
    try {
      await saveChanges(Object.fromEntries(toNumber.map((n) => [`members/${n.id}/register/memberNo`, n.memberNo])), {
        societyId,
        yearId,
        action: "update",
        entity: "register",
        summary: `Gave ${list} a membership number`,
        after: Object.fromEntries(toNumber.map((n) => [members.find((m) => m.id === n.id)?.name || n.id, n.memberNo])),
      });
      data.reload();
    } catch (err) {
      alert(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // Rows of each register (also used for Excel).
  const iRows = members.map((m, i) => {
    const r = m.register || {};
    return [
      numbered ? (r.memberNo ?? null) : i + 1,
      d(admissionOf(m)),
      r.entranceFee ?? null,
      m.name,
      r.address || formatMemberLocation(m),
      r.occupation || "",
      r.ageAtAdmission ?? null,
      (r.nominees || []).map(nomineeText).join("; "),
      d(r.nominatedOn),
      [r.shareCertificateNo && `Cert. ${r.shareCertificateNo}`, r.shareFrom != null && `${r.shareFrom}–${r.shareTo}`].filter(Boolean).join(", "),
      r.shares ?? null,
      r.shareValue ?? null,
      d(m.exitDate),
      cessationReason(m),
      r.remarks || "",
    ];
  });
  const jRows = current.map((m, i) => [
    i + 1,
    m.name,
    m.register?.address || formatMemberLocation(m),
    "Member",
    m.register?.shares ?? null,
    m.register?.shareValue ?? null,
  ]);
  // Locked before its members were kept with it: the shares as they were counted then.
  const oldCount = chart.defaults !== undefined && !chart.audited?.members;
  const held = sharesHeld(members, asOn, oldCount);
  const heldBy = (list: YearMember[]) => ({
    shares: list.reduce((sum, m) => sum + (Number(m.register?.shares) || 0), 0),
    value: list.reduce((sum, m) => sum + (Number(m.register?.shareValue) || 0), 0),
  });
  const capital = accounts ? Math.round(-(accounts.balances.get("shareCapital")?.closing || 0) * 100) / 100 || 0 : 0;
  const shareNotes =
    !accounts || !(held.shares || capital)
      ? []
      : [
          Math.abs(capital - held.value) < 0.005
            ? `Agrees with the share capital in the balance sheet: ₹${formatAmount(capital)}.`
            : `The balance sheet has share capital of ₹${formatAmount(capital)}: ₹${formatAmount(Math.abs(capital - held.value))} ${capital > held.value ? "more" : "less"} than this register.`,
        ];
  const shareHolders = members.filter((m) => (m.register?.shareCertificateNo || m.register?.shares) && !(m.joinDate && m.joinDate > asOn));
  const shareRows = shareHolders.map((m) => {
    const r = m.register || {};
    const buyer = m.nextMemberId ? byId.get(m.nextMemberId) : null;
    const waiting = !oldCount && sharesStillHeld(m, members, asOn);
    const holds = isCurrent(m, asOn) || waiting;
    const count = [r.shares && `${r.shares} shares`, r.shareValue && `₹${formatAmount(r.shareValue)}`].filter(Boolean).join(", ");
    // What has gone to someone else isn't in the columns, so that they add up to the total.
    return [
      r.shareCertificateNo || "",
      r.shareFrom != null ? `${r.shareFrom}–${r.shareTo}` : "",
      holds ? (r.shares ?? null) : null,
      holds ? (r.shareValue ?? null) : null,
      m.name,
      formatMemberLocation(m),
      d(r.shareIssuedOn),
      waiting
        ? `Flat sold to ${buyer?.name || "a new owner"} on ${d(m.exitDate)}; shares not transferred yet`
        : holds
          ? ""
          : `${buyer ? `${buyer.name} on ${d(m.exitDate)}` : `Ceased ${d(m.exitDate)}`}${count ? ` (${count})` : ""}`,
    ];
  });
  const nominationRows = members
    .filter((m) => (m.register?.nominees || []).some((n) => n.name))
    .flatMap((m) =>
      (m.register?.nominees || []).map((n, k) => [
        k === 0 ? m.name : "",
        k === 0 ? formatMemberLocation(m) : "",
        n.name,
        n.relation || "",
        n.share ?? null,
        n.address || "",
        k === 0 ? d(m.register?.nominatedOn) : "",
        k === 0 ? d(m.register?.nominationRecordedOn) : "",
      ]),
    );

  type Row = Array<string | number | null>;
  const TABLES: Record<View, { headers: string[]; widths: number[]; money?: number[]; rows: Row[]; total?: Row; notes?: string[] }> = {
    i: {
      headers: ["Sr.", "Admitted on", "Entrance fee", "Name", "Address", "Occupation", "Age", "Nominee(s)", "Nominated on", "Share certificate", "Shares", "Value (₹)", "Ceased on", "Reason", "Remarks"],
      widths: [6, 12, 12, 26, 24, 16, 6, 30, 12, 20, 6, 12, 12, 18, 20],
      money: [2, 11],
      rows: iRows,
    },
    j: {
      headers: ["Sr.", "Full name", "Address", "Class of member", "Shares", "Value (₹)"],
      widths: [6, 32, 32, 16, 8, 12],
      money: [5],
      rows: jRows,
      total: held.shares ? ["", `Total – ${current.length} member${current.length === 1 ? "" : "s"}`, "", "", heldBy(current).shares, heldBy(current).value] : undefined,
    },
    shares: {
      headers: ["Certificate", "Distinctive nos.", "Shares", "Value (₹)", "Held by", "Flat", "Issued on", "Transferred to"],
      widths: [12, 16, 8, 12, 28, 12, 12, 30],
      money: [3],
      rows: shareRows,
      total: ["Total", "", held.shares, held.value, "", "", "", ""],
      notes: shareNotes,
    },
    nominations: {
      headers: ["Member", "Flat", "Nominee", "Relation", "Share %", "Nominee's address", "Nominated on", "Recorded on"],
      widths: [26, 12, 26, 14, 8, 30, 12, 12],
      rows: nominationRows,
    },
  };

  const subtitleOf = (v: View) => (v === "j" || v === "shares" ? `As on ${formatDate(asOn)}` : `FY ${data.year?.year || ""}`);

  const exportExcel = (kind: FileKind = "excel") => {
    const tables: ExcelTable[] = VIEWS.map((v) => ({
      sheet: v.label,
      title: [data.society.name || "Society", v.title, subtitleOf(v.id)],
      columns: TABLES[v.id].headers.map((header, i) => ({
        header,
        width: TABLES[v.id].widths[i],
        money: TABLES[v.id].money?.includes(i),
      })),
      rows: TABLES[v.id].rows,
      ...(TABLES[v.id].rows.length && TABLES[v.id].total ? { footer: [TABLES[v.id].total as Row] } : {}),
      ...(TABLES[v.id].rows.length ? { notes: TABLES[v.id].notes } : {}),
    }));
    saveTables(kind, tables, fileName("Registers", data.society.name || "Society", data.year?.year || ""));
  };

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error}</Alert>
      </div>
    );
  }

  const table = TABLES[view];
  // The shares of a flat that was sold, while they are still in an earlier owner's name.
  const seller = form && !form.shareCertificateNo && !form.shares ? sharesOfFlat(form.member, members) : null;
  const sellerShares = seller && seller.id !== form?.member.id ? sharesPassedOn(seller.register) : null;
  const viewInfo = VIEWS.find((v) => v.id === view) as (typeof VIEWS)[number];
  const memberOfRow = (i: number): YearMember | null =>
    view === "i" ? members[i] : view === "j" ? current[i] : view === "shares" ? shareHolders[i] : null;

  return (
    <div className="page">
      <div className="no-print">
        <PageHeader
          title="Registers"
          description="The statutory registers the society keeps: members (I and J), shares and nominations. Fill in each member's details once; the registers follow."
          actions={
            <>
              {view === "shares" && (
                <Link className="btn btn-secondary" href={`/society/${societyId}/year/${yearId}/papers/share-certificate?member=all`}>
                  Share certificates
                </Link>
              )}
              <button type="button" className="btn btn-secondary" onClick={() => exportExcel("word")} title="Download as a Word file">
                <Icon name="file" /> Word
              </button>
              <AutoDownload run={() => exportExcel("word")} />
              <button type="button" className="btn btn-secondary" onClick={() => exportExcel("excel")}>
                <Icon name="download" /> Excel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => window.print()}>
                <Icon name="printer" /> Print
              </button>
            </>
          }
        />
        <div className="mb-4 space-y-3">
          {asLocked && access.canEditSociety && (
            <Alert tone="info" title="Members and shares as they were when the year was locked">
              To correct or add details, open Registers in a year that isn&apos;t locked.
            </Alert>
          )}
          {canEditSociety && toNumber.length > 0 && (
            <Alert
              tone="info"
              title={numbered ? `${toNumber.length} member${toNumber.length === 1 ? " has" : "s have"} no membership number` : "Give the members their numbers"}
              action={
                <button type="button" className="btn btn-secondary btn-sm" onClick={giveNumbers} disabled={busy}>
                  Give numbers
                </button>
              }
            >
              In the I register each member has a number of their own that never changes.
            </Alert>
          )}
          {!asLocked && (gaps.shares > 0 || gaps.nomination > 0 || gaps.admission > 0) && (
            <Alert tone="info" title="Details missing">
              {[
                gaps.admission && `${gaps.admission} member${gaps.admission === 1 ? "" : "s"} without a date of admission`,
                gaps.shares && `${gaps.shares} current member${gaps.shares === 1 ? "" : "s"} without a share certificate`,
                gaps.nomination && `${gaps.nomination} without a nomination`,
              ]
                .filter(Boolean)
                .join(" · ")}
              . Use the edit button on a row.
            </Alert>
          )}
          {overlaps.map(([a, b]) => (
            <Alert key={`${a.id}-${b.id}`} tone="warning">
              {a.name} and {b.name} hold overlapping share numbers.
            </Alert>
          ))}
        </div>
        <div className="mb-4 flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1" role="tablist" aria-label="Register">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              className={`btn btn-sm ${view === v.id ? "bg-white text-slate-900 shadow-sm" : "btn-ghost"}`}
              onClick={() => setView(v.id)}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      <div className={`card print-part overflow-hidden print:overflow-visible ${view === "j" ? "" : "print-wide"}`}>
        <div className="hidden print:block">
          <DocumentHeader
            society={data.society}
            title={viewInfo.title}
            subtitle={subtitleOf(view)}
          />
        </div>
        {table.rows.length === 0 ? (
          <EmptyState
            icon="users"
            title="Nothing here yet"
            description={
              view === "shares"
                ? "Add share certificate numbers in the I register (edit a member)."
                : view === "nominations"
                  ? "Add nominations in the I register (edit a member)."
                  : "Add members first."
            }
          />
        ) : (
          <div className="overflow-x-auto print:overflow-visible">
            <table
              className={`table text-sm print:[&_td]:whitespace-normal print:[&_td]:px-[1mm] print:[&_th]:whitespace-normal print:[&_th]:px-[1mm] ${
                view === "i" ? "print:text-[7.5pt] print:[&_th]:text-[7pt]" : "print:text-[9pt] print:[&_th]:text-[8pt]"
              }`}
            >
              <thead>
                <tr>
                  {table.headers.map((h, i) => (
                    <th key={h} className={table.money?.includes(i) ? "num" : ""}>
                      {h}
                    </th>
                  ))}
                  {canEditSociety && view !== "nominations" && <th className="no-print" />}
                </tr>
              </thead>
              <tbody>
                {table.rows.map((row, i) => {
                  const m = memberOfRow(i);
                  return (
                    <tr key={i}>
                      {row.map((cell, k) => (
                        <td key={k} className={table.money?.includes(k) ? "num" : ""}>
                          {cell === null || cell === "" ? "" : table.money?.includes(k) ? formatMoney(Number(cell)) : cell}
                        </td>
                      ))}
                      {canEditSociety && view !== "nominations" && (
                        <td className="no-print w-px">
                          {m && (
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon btn-sm"
                              aria-label={`Edit register details of ${m.name}`}
                              onClick={() => open(m)}
                            >
                              <Icon name="edit" />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              {table.total && (
                <tfoot className="print:table-row-group">
                  <tr className="font-semibold">
                    {table.total.map((cell, k) => (
                      <td key={k} className={table.money?.includes(k) ? "num" : ""}>
                        {table.money?.includes(k) ? formatMoney(Number(cell)) : cell}
                      </td>
                    ))}
                    {canEditSociety && <td className="no-print" />}
                  </tr>
                </tfoot>
              )}
            </table>
            {table.notes?.map((n) => (
              <p key={n} className="px-4 py-3 text-sm text-slate-700">
                {n}
              </p>
            ))}
          </div>
        )}
      </div>

      <Modal
        isOpen={form !== null}
        onClose={() => setForm(null)}
        title={form ? `Register details – ${form.member.name}` : ""}
        description={form ? formatMemberLocation(form.member) : undefined}
        size="lg"
        unsaved={!!form && JSON.stringify(form) !== opened}
      >
        {form && (
          <form onSubmit={save} className="space-y-5">
            <fieldset className="grid gap-3 sm:grid-cols-3">
              <legend className="mb-2 text-sm font-semibold text-slate-900">Membership</legend>
              <Field label="Membership no." htmlFor="r-no">
                <input id="r-no" className="input" type="number" min="1" step="1" value={form.memberNo} onChange={(e) => setForm({ ...form, memberNo: e.target.value })} />
              </Field>
              <Field label="Admitted on">
                <DatePicker value={form.admissionDate} onChange={(v) => setForm({ ...form, admissionDate: v })} />
              </Field>
              <Field label="Entrance fee (₹)" htmlFor="r-fee">
                <input id="r-fee" className="input" type="number" min="0" value={form.entranceFee} onChange={(e) => setForm({ ...form, entranceFee: e.target.value })} />
              </Field>
              <Field label="Age at admission" htmlFor="r-age">
                <input id="r-age" className="input" type="number" min="18" value={form.ageAtAdmission} onChange={(e) => setForm({ ...form, ageAtAdmission: e.target.value })} />
              </Field>
              <Field label="Address (if not the flat)" htmlFor="r-address">
                <input id="r-address" className="input" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
              </Field>
              <Field label="Occupation" htmlFor="r-occupation">
                <input id="r-occupation" className="input" value={form.occupation} onChange={(e) => setForm({ ...form, occupation: e.target.value })} />
              </Field>
            </fieldset>

            <fieldset className="grid gap-3 sm:grid-cols-3">
              <legend className="mb-2 text-sm font-semibold text-slate-900">Shares</legend>
              {sellerShares && (
                <div className="sm:col-span-3">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() =>
                      setForm({
                        ...form,
                        shareCertificateNo: sellerShares.shareCertificateNo || "",
                        shareFrom: sellerShares.shareFrom != null ? String(sellerShares.shareFrom) : "",
                        shareTo: sellerShares.shareTo != null ? String(sellerShares.shareTo) : "",
                        shares: sellerShares.shares != null ? String(sellerShares.shares) : "",
                        shareValue: sellerShares.shareValue != null ? String(sellerShares.shareValue) : "",
                        shareIssuedOn: d(sellerShares.shareIssuedOn),
                      })
                    }
                  >
                    <Icon name="swap" /> Take over {seller?.name}&apos;s shares ({sharesText(sellerShares)})
                  </button>
                </div>
              )}
              <Field label="Certificate no." htmlFor="r-cert">
                <input id="r-cert" className="input" value={form.shareCertificateNo} onChange={(e) => setForm({ ...form, shareCertificateNo: e.target.value })} />
              </Field>
              <Field label="Distinctive nos. from" htmlFor="r-from">
                <input id="r-from" className="input" type="number" min="1" value={form.shareFrom} onChange={(e) => setForm({ ...form, shareFrom: e.target.value })} />
              </Field>
              <Field label="to" htmlFor="r-to">
                <input id="r-to" className="input" type="number" min="1" value={form.shareTo} onChange={(e) => setForm({ ...form, shareTo: e.target.value })} />
              </Field>
              <Field label="Number of shares" htmlFor="r-shares">
                <input id="r-shares" className="input" type="number" min="1" value={form.shares} onChange={(e) => setForm({ ...form, shares: e.target.value })} />
              </Field>
              <Field label="Total value of these shares (₹)" htmlFor="r-value" hint="e.g. 10 shares of ₹50 = 500">
                <input id="r-value" className="input" type="number" min="0" value={form.shareValue} onChange={(e) => setForm({ ...form, shareValue: e.target.value })} />
              </Field>
              <Field label="Issued on">
                <DatePicker value={form.shareIssuedOn} onChange={(v) => setForm({ ...form, shareIssuedOn: v })} />
              </Field>
            </fieldset>

            <fieldset className="space-y-3">
              <legend className="mb-2 text-sm font-semibold text-slate-900">Nomination</legend>
              {form.nominees.map((n, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[2fr_1fr_80px_2fr_auto]">
                  <input className="input" aria-label="Nominee's name" placeholder="Nominee's name" value={n.name} onChange={(e) => setForm({ ...form, nominees: form.nominees.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)) })} />
                  <input className="input" aria-label="Relation" placeholder="Relation" value={n.relation} onChange={(e) => setForm({ ...form, nominees: form.nominees.map((x, k) => (k === i ? { ...x, relation: e.target.value } : x)) })} />
                  <input className="input" aria-label="Share %" placeholder="%" type="number" min="0" max="100" value={n.share} onChange={(e) => setForm({ ...form, nominees: form.nominees.map((x, k) => (k === i ? { ...x, share: e.target.value } : x)) })} />
                  <input className="input" aria-label="Nominee's address" placeholder="Address" value={n.address} onChange={(e) => setForm({ ...form, nominees: form.nominees.map((x, k) => (k === i ? { ...x, address: e.target.value } : x)) })} />
                  <button type="button" className="btn btn-ghost btn-icon" aria-label="Remove nominee" onClick={() => setForm({ ...form, nominees: form.nominees.filter((_, k) => k !== i) })}>
                    <Icon name="x" />
                  </button>
                </div>
              ))}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setForm({ ...form, nominees: [...form.nominees, { name: "", relation: "", share: "", address: "" }] })}>
                <Icon name="plus" /> Add nominee
              </button>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Nominated on">
                  <DatePicker value={form.nominatedOn} onChange={(v) => setForm({ ...form, nominatedOn: v })} />
                </Field>
                <Field label="Recorded by the committee on">
                  <DatePicker value={form.nominationRecordedOn} onChange={(v) => setForm({ ...form, nominationRecordedOn: v })} />
                </Field>
              </div>
            </fieldset>

            {form.member.exitDate && (
              <Field label={`Ceased on ${formatDate(form.member.exitDate)} because`} htmlFor="r-reason">
                <select id="r-reason" className="input" value={form.cessationReason} onChange={(e) => setForm({ ...form, cessationReason: e.target.value })}>
                  <option value="">Not recorded</option>
                  {CESSATION_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Remarks" htmlFor="r-remarks">
              <input id="r-remarks" className="input" value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} />
            </Field>
            {error && <Alert tone="danger">{error}</Alert>}
            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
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
    </div>
  );
}
