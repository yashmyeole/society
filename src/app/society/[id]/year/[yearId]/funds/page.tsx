"use client";

import { type ReactNode, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { DatePicker } from "@/components/DatePicker";
import { FundOptions } from "@/components/DepositFields";
import { FdClosingForm } from "@/components/FdClosingForm";
import { FdInterestForm } from "@/components/FdInterestForm";
import { FdRenewalForm } from "@/components/FdRenewalForm";
import { FdReopenForm } from "@/components/FdReopenForm";
import { SavedNote } from "@/components/SavedNote";
import { Alert, Badge, EmptyState, Field, PageHeader, PageLoader, Section, StatCard } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { changedPaths } from "@/lib/updatePaths";
import {
  type FixedDeposit,
  RESERVE_FUND,
  canBeInterest,
  depositLabel,
  fdValue,
  fdsHeldOn,
  fdsOfBooks,
  interestBuiltUp,
} from "@/lib/accounts";
import { isStored, newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import {
  countedInterest,
  depositName,
  depositsAtBooks,
  depositsOfYear,
  fundsInDeposits,
  interestOfYear,
  interestAdded,
  interestWithoutName,
  investmentRegister,
  withoutRate,
} from "@/lib/fdInterest";
import { enteredWithEnd } from "@/lib/fdReopen";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import { highRateQuestion, newDepositProblem } from "@/lib/newDeposit";
import { type ExcelTable, fileName } from "@/lib/tableExcel";
import { FD_INTEREST_HEAD, FD_INTEREST_HEADS } from "@/lib/transactionHeads";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { chartFor, useAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";
import { takenBackNotes } from "@/lib/yearEndReport";

const footerClass = "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end";
const DAY = 86400000;

/** Below what a fund used: a receipt that was taken back was not spent. */
const TakenBack = ({ fund: { used, takenBack } }: { fund: { used: number; takenBack?: number } }) =>
  takenBack ? (
    <span className="block text-xs font-normal text-slate-500">
      {takenBack < used ? `of it ${formatMoney(takenBack)} ` : ""}a receipt taken back
    </span>
  ) : null;

type FdForm = {
  id?: string;
  bank: string;
  number: string;
  principal: string;
  rate: string;
  startDate: string;
  maturityDate: string;
  /** "": not chosen yet. */
  payout: "" | "cumulative" | "payout";
  fundId: string;
  note: string;
  /** A deposit that ended: when. */
  closedOn: string;
};

const blankFd: FdForm = {
  bank: "",
  number: "",
  principal: "",
  rate: "",
  startDate: "",
  maturityDate: "",
  payout: "",
  fundId: "",
  note: "",
  closedOn: "",
};

export default function FundsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { user } = useAuth();
  const { canEdit, canEditSociety, ownerId } = useYearAccess();
  const accounts = useAccounts(data);
  const chart = chartFor(data);
  const [now] = useState(() => Date.now());
  const range = getFinancialYearRange(data.year?.year);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fdForm, setFdForm] = useState<FdForm | null>(null);
  /** The deposit that ended. */
  const [closing, setClosing] = useState<FixedDeposit | null>(null);
  const [saved, setSaved] = useState("");
  /** The deposit being renewed. */
  const [renewing, setRenewing] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  /** The interest of the year is being entered. */
  const [entering, setEntering] = useState(false);
  /** The deposit whose end was a mistake. */
  const [reopening, setReopening] = useState<FixedDeposit | null>(null);
  /** Something was typed in the open dialog. */
  const [typed, setTyped] = useState(false);

  const yearEnd = range ? range.end - 1 : now;
  const valueDate = Math.min(now, yearEnd);
  const yearOver = now > yearEnd;
  const journals = data.year?.journals;
  // A locked year keeps the deposits its balance sheet was printed with.
  const fds = useMemo(() => fdsOfBooks(chart, data.fds), [chart, data.fds]);
  const locked = !!data.year?.lock;
  const canChange = canEditSociety && !locked;
  /** The register has the deposits of all years. */
  const ofYear = useMemo(
    () => (range ? depositsOfYear(fds, range) : fds),
    [fds, range],
  );
  const held = useMemo(() => fdsHeldOn(fds, valueDate), [fds, valueDate]);
  const shown = showAll ? fds : ofYear;
  const totalPrincipal = held.reduce((s, f) => s + f.principal, 0);
  const worth = (f: FixedDeposit) => (f.payout === "cumulative" ? fdValue(f, valueDate) : f.principal);
  const totalValue = held.reduce((s, f) => s + worth(f), 0);
  const inBooks = accounts?.balances.get("investments")?.closing ?? 0;
  /** What the books hold beyond the amounts put in; interest they added, when the deposits can have earned it. */
  const beyond = Math.round((inBooks - totalPrincipal) * 100) / 100 || 0;
  const agrees = Math.abs(beyond) < 1 || (held.length > 0 && canBeInterest(held, valueDate, beyond));
  const maturing = yearOver ? [] : held.filter((f) => f.status === "active" && f.maturityDate >= now && f.maturityDate - now <= 45 * DAY);
  const overdue = held.filter((f) => f.status === "active" && f.maturityDate < valueDate);

  // Interest of the year that stayed in the deposits: what isn't in the books yet.
  const interest = useMemo(() => (range ? interestOfYear(fds, range, chart, journals, data.societyYears) : []), [fds, range, chart, journals, data.societyYears]);
  const toEnter = interest.filter((l) => !l.entered && l.atEnd !== "all");
  /** Entered with the end of the deposit, in a later year. */
  const atEnd = interest.filter((l) => !l.entered && l.atEnd === "all");
  const noName = interestWithoutName(journals);
  const toEnterTotal = toEnter.reduce((s, l) => s + l.amount, 0);
  const soFar = range && !yearOver ? interestBuiltUp(fds, { start: range.start, end: valueDate + 1 }, chart).reduce((s, [, n]) => s + n, 0) : 0;
  /** F.D. interest entered as not yet received: it may be of the same deposits. */
  const waiting = Object.values(journals || {}).reduce(
    (sum, j) =>
      (j.lines || []).some((l) => l.account === "accruedIncome" && Number(l.debit) > 0)
        ? sum + (j.lines || []).reduce((s, l) => s + (FD_INTEREST_HEADS.includes(l.account.replace(/^inc:/, "")) ? Number(l.credit) || 0 : 0), 0)
        : sum,
    0,
  );
  const noRate = withoutRate(held);
  /** Their interest comes into the bank as the year's income, though it is the fund's. */
  const paidForFunds = held.filter((f) => f.payout === "payout" && f.fundId && chart.funds?.[f.fundId]);
  const cameIn =
    waiting > 0.004 || data.transactions.some((t) => t.transactionType === "income" && !t.endedFdId && FD_INTEREST_HEADS.includes(t.incomeType || ""));
  const movedToFunds = Object.values(journals || {}).some((j) => j.preset === "fund-interest");

  /** Interest the books have added to each deposit. */
  const known = useMemo(() => interestAdded(fds, data.year || {}, data.societyYears, chart), [fds, data.year, data.societyYears, chart]);
  /** … and what “Closed” and “Renew” leave out. */
  const counted = useMemo(
    () => countedInterest(fds, { date: valueDate, inBooks, year: data.year || {}, years: data.societyYears, chart }),
    [fds, valueDate, inBooks, data.year, data.societyYears, chart],
  );
  const amounts = useMemo(() => depositsAtBooks(held, { inBooks, date: valueDate, known }), [held, inBooks, valueDate, known]);
  const covered = accounts ? fundsInDeposits(accounts.funds, held, amounts, chart) : [];
  const enteredWith = (fd: FixedDeposit) => enteredWithEnd(fd, { transactions: data.transactions, journals, fds });
  /** The other year a deposit ended in: what was entered then stands there. */
  const endedIn = (fd: FixedDeposit) => {
    const on = fd.closedOn || 0;
    const year = data.societyYears.find((y) => {
      const held = getFinancialYearRange(y.year);
      return !!held && on >= held.start && on < held.end;
    });
    return year && year.id !== yearId ? { label: year.year, href: `/society/${societyId}/year/${year.id}/funds` } : null;
  };

  /** Why nothing is asked for of a deposit whose interest was entered when it ended, and how its part comes here if it is wanted. */
  const endedSince = ({ fd, amount }: { fd: FixedDeposit; amount: number }) => {
    const there = endedIn(fd);
    const later = there ? `FY ${there.label}` : "the year it ended in";
    const next = there && data.nextYear && there.label === data.nextYear.year && !(fd.fundId && chart.funds?.[fd.fundId]);
    const done = `${depositName(fd)} ended on ${formatDate(fd.closedOn || 0)}, and all its interest was entered then, in ${later}. About ${formatMoney(amount)} of it was earned in this year; nothing has to be done.`;
    // Entered here too, it would count twice: the locked year has all of it.
    if (data.societyYears.find((y) => y.year === there?.label)?.lock) return done;
    return `${done} ${
      waiting > 0.004
        ? `${formatMoney(waiting)} of F.D. interest is entered here as “not yet received”: the next year takes that off by itself.`
        : next
          ? `If your auditor wants that part here, enter it in Adjustments as “Income earned, not yet received”, under “${FD_INTEREST_HEAD}”, and bring last year's figures forward again in ${later}: it is taken off there by itself.`
          : `If your auditor wants that part here, first press “Open again” for this F.D. in ${later}. Then enter the interest here, bring the figures forward, and end the F.D. there again.`
    }`;
  };

  const saveFd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fdForm) return;
    const principal = Number(fdForm.principal);
    const rate = Number(fdForm.rate) || 0;
    const start = parseDDMMYYYY(fdForm.startDate);
    const maturity = parseDDMMYYYY(fdForm.maturityDate);
    const id = fdForm.id || newKey(`societies/${societyId}/fds`);
    const before = data.fds.find((f) => f.id === id);
    // A bank may keep the number when it renews: the old line, closed, then has it too.
    const taken = data.fds.filter((f) => f.id !== id && (!before || f.status === "active")).map((f) => f.number);
    const problem = newDepositProblem(
      { number: fdForm.number, bank: fdForm.bank, start: fdForm.startDate, maturity: fdForm.maturityDate, amount: principal, rate, payout: fdForm.payout },
      taken,
    );
    if (problem || start === null || maturity === null || !fdForm.payout) {
      setError(problem);
      return;
    }
    const endedOn = before?.status === "closed" ? parseDDMMYYYY(fdForm.closedOn) : null;
    if (before?.status === "closed" && (endedOn === null || endedOn <= start || endedOn > now)) {
      setError("Enter the day the F.D. ended: after it was made, and not after today.");
      return;
    }
    if (rate && highRateQuestion(rate) && !window.confirm(highRateQuestion(rate))) return;
    if (
      before?.status === "active" &&
      start !== before.startDate &&
      start >= before.maturityDate &&
      !window.confirm(
        "These are the dates of a new F.D., after this one ended.\n\nIf the bank renewed it, press Cancel and use “Renew”: the old F.D. then stays in last year's balance sheet. Press OK only if the dates were typed wrongly before.",
      )
    ) {
      return;
    }
    const record = {
      bank: fdForm.bank.trim(),
      number: fdForm.number.trim(),
      principal: Math.round(principal * 100) / 100,
      rate,
      startDate: start,
      maturityDate: maturity,
      payout: fdForm.payout,
      fundId: fdForm.fundId || null,
      note: fdForm.note.trim(),
      status: before?.status || "active",
      closedOn: endedOn,
      closedWith: before?.closedWith ?? null,
    };
    setBusy(true);
    setError("");
    try {
      const path = `societies/${societyId}/fds/${id}`;
      await saveChanges(
        // Only what changed: the deposit can have been closed on another computer meanwhile.
        before && (await isStored(path)) ? changedPaths(path, before, { ...before, ...record }) : { [path]: record },
        {
          societyId,
          yearId,
          action: before ? "update" : "create",
          entity: "fd",
          entityId: id,
          summary: `FD ${record.number || ""} ${record.bank}: ${formatMoney(record.principal)} @ ${rate}% till ${formatDate(maturity)}`,
          before: before || null,
          after: record,
        },
      );
      setFdForm(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const deleteFd = async (fd: FixedDeposit) => {
    if (!window.confirm(`Delete FD ${fd.number || ""} at ${fd.bank} from the register? Use “Closed” for a deposit that matured.`)) return;
    try {
      await saveChanges(
        { [`societies/${societyId}/fds/${fd.id}`]: null },
        {
          societyId,
          yearId,
          action: "delete",
          entity: "fd",
          entityId: fd.id,
          summary: `Deleted FD ${fd.number || ""} ${fd.bank} ${formatMoney(fd.principal)}`,
          before: fd,
        },
      );
      data.reload();
    } catch (err) {
      alert(saveErrorMessage(err));
    }
  };

  const fundName = (id?: string | null) => (id === RESERVE_FUND ? "Reserve Fund" : (id && chart.funds?.[id]?.name) || "");

  const exportExcel = (kind: FileKind = "excel") => {
    const society = data.society.name || "Society";
    const label = data.year?.year || "";
    const tables: ExcelTable[] = [
      {
        sheet: "Funds",
        title: [society, `Funds – FY ${label}`],
        columns: [
          { header: "Fund", width: 34 },
          { header: "Opening", width: 16, money: true },
          { header: "Added", width: 16, money: true },
          { header: "Used", width: 16, money: true },
          { header: "Closing", width: 16, money: true },
        ],
        rows: (accounts?.funds || []).map((f) => [f.name, f.opening, f.added, f.used, f.closing]),
        notes: takenBackNotes(accounts?.funds || []),
      },
      ...(covered.length
        ? [
            {
              sheet: "Funds in deposits",
              title: [society, `Funds and the fixed deposits held for them, on ${formatDate(valueDate)}`],
              columns: [
                { header: "Fund", width: 34 },
                { header: "Balance of the fund (₹)", width: 18, money: true },
                { header: "In fixed deposits (₹)", width: 18, money: true },
                { header: "Difference (₹)", width: 18, money: true },
              ],
              rows: covered.map((c) => [c.name, c.balance, c.deposits, c.short]),
              notes: ["Difference: what of the fund isn't in fixed deposits. With a minus, more is in deposits than the fund has."],
            },
          ]
        : []),
      ...(ofYear.length
        ? [investmentRegister(ofYear, { society, yearLabel: label, asOf: valueDate, amounts, journals, transactions: data.transactions, fundName })]
        : []),
    ];
    return saveTables(kind, tables, fileName("Funds and FDs", data.society.name || "society", label));
  };

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error || !accounts) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error || "This financial year's dates couldn't be read."}</Alert>
      </div>
    );
  }

  const funds = accounts.funds;

  /** A deposit that ended after this year was held on its last day. */
  const isHeld = (f: FixedDeposit) => held.some((h) => h.id === f.id);
  const stateOf = (f: FixedDeposit): ReactNode => {
    const next = f.closedWith?.renewedAs ? fds.find((n) => n.id === f.closedWith?.renewedAs) : undefined;
    if (f.status === "closed") {
      return (
        <Badge tone="slate">
          {next ? "Renewed" : "Ended"} {f.closedOn ? formatDate(f.closedOn) : ""}
          {next?.number ? ` as no. ${next.number}` : ""}
        </Badge>
      );
    }
    return range && f.startDate >= range.end ? <Badge tone="slate">Made after this year</Badge> : null;
  };
  const openEdit = (f: FixedDeposit) => {
    setError("");
    setTyped(false);
    setFdForm({
      id: f.id,
      bank: f.bank,
      number: f.number,
      principal: String(f.principal),
      rate: f.rate ? String(f.rate) : "",
      startDate: formatDate(f.startDate),
      maturityDate: formatDate(f.maturityDate),
      payout: f.payout,
      fundId: f.fundId || "",
      note: f.note || "",
      closedOn: f.closedOn ? formatDate(f.closedOn) : "",
    });
  };
  const buttons = (f: FixedDeposit) =>
    canChange && (
      <>
        <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`Edit FD ${f.number}`} onClick={() => openEdit(f)}>
          <Icon name="edit" />
        </button>
        {f.status === "active" && canEdit && range && f.startDate < range.end && (
          <>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label={`Renew FD ${f.number}`}
              onClick={() => {
                setTyped(false);
                setRenewing(f.id);
              }}
            >
              Renew
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label={`FD ${f.number} closed`}
              onClick={() => {
                setTyped(false);
                setClosing(f);
              }}
            >
              Closed
            </button>
          </>
        )}
        {f.status === "closed" && canEdit && (
          <button type="button" className="btn btn-ghost btn-sm" aria-label={`Open FD ${f.number} again`} onClick={() => setReopening(f)}>
            Open again
          </button>
        )}
        <button type="button" className="btn btn-danger-ghost btn-icon btn-sm" aria-label={`Delete FD ${f.number}`} onClick={() => deleteFd(f)}>
          <Icon name="trash" />
        </button>
      </>
    );
  const editedFd = fdForm?.id ? data.fds.find((f) => f.id === fdForm.id) : undefined;
  const editedEnd = editedFd?.status === "closed" ? enteredWith(editedFd) : null;
  const names = (list: FixedDeposit[]) => list.map((f) => depositName(f) || depositLabel(f)).join(", ");

  return (
    <div className="page">
      <PageHeader
        title="Funds & fixed deposits"
        description="What each fund received and spent this year, and the register of the society's fixed deposits."
        actions={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => exportExcel("word")} title="Download as a Word file">
              <Icon name="file" /> Word
            </button>
            <AutoDownload run={() => exportExcel("word")} />
            <button type="button" className="btn btn-secondary" onClick={() => exportExcel("excel")}>
              <Icon name="download" /> Excel
            </button>
            {canChange && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setError("");
                  setTyped(false);
                  setFdForm(blankFd);
                }}
              >
                <Icon name="plus" /> Add FD
              </button>
            )}
          </>
        }
      />
      <div className="space-y-6">
        {error && <Alert tone="danger">{error}</Alert>}

        <Section
          title="Funds"
          description={`FY ${data.year?.year}: opening balance, what was added (members' contributions, interest, transfers) and what was used.`}
          actions={
            canEditSociety && (
              <Link href={`${base}/last-year#funds`} className="btn btn-ghost btn-sm">
                <Icon name="settings" /> Set up funds
              </Link>
            )
          }
          flush
        >
          {funds.length === 0 ? (
            <EmptyState
              icon="wallet"
              title="No funds yet"
              description="The Reserve Fund appears here once entrance fees, transfer fees or donations are received. Add the sinking fund, repairs fund or others, then choose in “Income & expense heads” which charges or heads build them up."
              action={
                <Link href={`${base}/last-year#funds`} className="btn btn-primary">
                  Add a fund
                </Link>
              }
            />
          ) : (
            <>
              <ul className="divide-y divide-slate-100 sm:hidden">
                {funds.map((f) => (
                  <li key={f.id} className="px-4 py-3">
                    <Link className="link font-medium" href={`${base}/accounts?view=ledger&account=${encodeURIComponent(f.account)}`}>
                      {f.name}
                    </Link>
                    <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-sm text-slate-600">
                      {(
                        [
                          ["Opening", f.opening],
                          ["Added", f.added],
                          ["Used", f.used],
                        ] as const
                      ).map(([label, amount]) => (
                        <div key={label} className="contents">
                          <dt>{label}</dt>
                          <dd className="tabular text-right">
                            {amount ? formatMoney(amount) : "—"}
                            {label === "Used" && <TakenBack fund={f} />}
                          </dd>
                        </div>
                      ))}
                      <dt className="font-semibold text-slate-900">Closing</dt>
                      <dd className="tabular text-right font-semibold text-slate-900">{formatMoney(f.closing)}</dd>
                    </dl>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto sm:block">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Fund</th>
                      <th className="num">Opening</th>
                      <th className="num">Added</th>
                      <th className="num">Used</th>
                      <th className="num">Closing</th>
                    </tr>
                  </thead>
                  <tbody>
                    {funds.map((f) => (
                      <tr key={f.id}>
                        <td>
                          <Link className="link font-medium" href={`${base}/accounts?view=ledger&account=${encodeURIComponent(f.account)}`}>
                            {f.name}
                          </Link>
                        </td>
                        <td className="num">{formatMoney(f.opening)}</td>
                        <td className="num text-in">{f.added ? formatMoney(f.added) : "—"}</td>
                        <td className="num text-out">
                          {f.used ? formatMoney(f.used) : "—"}
                          <TakenBack fund={f} />
                        </td>
                        <td className="num font-semibold">{formatMoney(f.closing)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Section>

        {covered.length > 0 && (
          <Section
            title="Funds and their fixed deposits"
            description={`How much of each fund is kept in fixed deposits on ${formatDate(valueDate)}, by the fund marked on each F.D. The auditor asks for this.`}
            flush
          >
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Fund</th>
                    <th className="num">Balance</th>
                    <th className="num">In F.D.s</th>
                    <th className="num">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {covered.map((c) => (
                    <tr key={c.name}>
                      <td className="font-medium text-slate-900">{c.name}</td>
                      <td className="num">{formatMoney(c.balance)}</td>
                      <td className="num">{c.deposits ? formatMoney(c.deposits) : "—"}</td>
                      <td className="num">
                        {Math.abs(c.short) < 1 ? "—" : formatMoney(Math.abs(c.short))}
                        {Math.abs(c.short) >= 1 && <span className="block text-xs text-slate-500">{c.short > 0 ? "not in F.D.s" : "more than the fund"}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard
            label={`Deposits held on ${formatDate(valueDate)}`}
            value={formatMoney(totalPrincipal)}
            hint={`${held.length} F.D.${held.length === 1 ? "" : "s"}, amount put in`}
          />
          <StatCard
            label={`Worth on ${formatDate(valueDate)}`}
            value={formatMoney(totalValue)}
            hint="With the interest that has grown in them (estimate)"
          />
          <StatCard
            label="In the balance sheet"
            value={formatMoney(inBooks)}
            hint={agrees && beyond >= 1 ? `${formatMoney(beyond)} of it is interest added to the F.D.s` : "Fixed deposits in the books"}
          />
        </div>

        {inBooks < -0.004 && (
          <Alert
            tone="warning"
            title="Investments in the books are negative"
            action={
              canEdit && (
                <Link href={`${base}/last-year`} className="btn btn-secondary btn-sm">
                  Last year&apos;s figures
                </Link>
              )
            }
          >
            More came back from closed FDs ({formatMoney(-inBooks)} more) than was put into FDs this year: those FDs were
            made in earlier years. Enter the FDs held on the first day of the year as the opening balance of
            investments, and add them to the register. If an “F.D. Closed” entry includes the interest, split the
            interest into “{FD_INTEREST_HEAD}”.
          </Alert>
        )}
        {overdue.length > 0 && (
          <Alert tone="warning" title="Matured, still marked active">
            {overdue.map((f) => `${f.bank} ${f.number} (${formatDate(f.maturityDate)})`).join(", ")}. Press “Renew” if the
            bank made a new F.D. of the money, or “Closed” if it was paid out.
          </Alert>
        )}
        {maturing.length > 0 && (
          <Alert tone="info" title="Maturing in the next 45 days">
            {maturing.map((f) => `${f.bank} ${f.number}: ${formatMoney(f.principal)} on ${formatDate(f.maturityDate)}`).join("; ")}.
          </Alert>
        )}
        {!agrees && inBooks >= -0.004 && fds.length > 0 && (
          <Alert tone="warning" title="The register and the books differ">
            {held.length > 0 ? (
              <>
                The F.D.s here were made for {formatMoney(totalPrincipal)}, the books have {formatMoney(inBooks)}:{" "}
                {formatMoney(Math.abs(beyond))} {beyond > 0 ? "more, and that is too much to be interest" : "less"}.
              </>
            ) : (
              <>The books have {formatMoney(inBooks)} of fixed deposits, but the register has none for this day.</>
            )}{" "}
            Check that every F.D. made or ended is entered in Money in &amp; out under “Fixed Deposit” or “F.D. Closed”, that each one is in
            the register, and the investments in Last year&apos;s figures.
          </Alert>
        )}
        {noRate.length > 0 && canChange && (
          <Alert tone="info" title={`${noRate.length === 1 ? "An F.D. has" : `${noRate.length} F.D.s have`} no interest rate`}>
            {names(noRate)}. Without a rate no interest can be worked out. Press the pencil on its line and enter the rate, and whether
            the interest is added to the F.D. or paid into the bank.
          </Alert>
        )}
        {soFar > 0.004 && (
          <Alert tone="info" title={`About ${formatMoney(soFar)} of interest has grown in the F.D.s since ${formatDate(range?.start || 0)}`}>
            Nothing to do now. When the year is over you can enter the whole year&apos;s interest here; for an F.D. that ends before that,
            it is entered with “Renew” or “Closed”.
          </Alert>
        )}
        {yearOver && toEnter.length > 0 && canEdit && (
          <Alert
            tone="info"
            title={`${formatMoney(toEnterTotal)} of F.D. interest isn't in the accounts of FY ${data.year?.year}`}
            action={
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setTyped(false);
                  setEntering(true);
                }}
              >
                Enter the interest
              </button>
            }
          >
            {toEnter.map((l) => `${depositName(l.fd)}: about ${formatMoney(l.amount)}`).join("; ")}. The bank added it to the F.D.
            {toEnter.length === 1 ? "" : "s"}, so it isn&apos;t in Money in &amp; out.
            {waiting > 0.004 &&
              ` ${formatMoney(waiting)} of F.D. interest is entered as “not yet received”: if that is of ${
                toEnter.length === 1 ? "this F.D." : "one of these F.D.s"
              }, don't enter it again.`}
            {noName > 0.004 &&
              ` ${formatMoney(noName)} is entered in Adjustments without naming the F.D.: if that is of ${
                toEnter.length === 1 ? "this F.D." : "one of these F.D.s"
              }, don't enter it again.`}
            {toEnter
              .filter((l) => l.atEnd)
              .map((l) => ` ${depositName(l.fd)} ended on ${formatDate(l.fd.closedOn || 0)}: if all its interest was entered then, leave it out here.`)}
          </Alert>
        )}
        {yearOver && canEdit && atEnd.length > 0 && (
          <Alert tone="info" title={`Interest of ${atEnd.length === 1 ? "an F.D. that has" : "F.D.s that have"} ended since`}>
            {atEnd.map((l) => (
              <p key={l.fd.id}>{endedSince(l)}</p>
            ))}
          </Alert>
        )}
        {yearOver && interest.some((l) => l.entered) && !toEnter.length && canEdit && (
          <Alert tone="success">
            The year&apos;s interest on the {atEnd.length ? "other growing" : "growing"} F.D.s is in the accounts. If the bank&apos;s certificate has other figures, change them in{" "}
            <Link className="link" href={`${base}/adjustments`}>
              Adjustments
            </Link>
            .
          </Alert>
        )}
        {paidForFunds.length > 0 && cameIn && !movedToFunds && canEdit && (
          <Alert tone="info" title="Interest that belongs to a fund">
            {names(paidForFunds)} {paidForFunds.length === 1 ? "is" : "are"} held for a fund and paid into the bank, so the interest counts as
            the year&apos;s income. To give it to the fund, choose “F.D. interest received that belongs to a fund” in{" "}
            <Link className="link" href={`${base}/adjustments`}>
              Adjustments
            </Link>
            .
          </Alert>
        )}

        <Section
          title="Fixed deposit register"
          description={
            locked
              ? "This year is locked. To change the register, open the year that is running."
              : `The F.D.s of FY ${data.year?.year}: held on ${formatDate(valueDate)}, or made or ended in the year.`
          }
          actions={
            fds.length > ofYear.length && (
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                Show those of other years too
              </label>
            )
          }
          flush
        >
          {shown.length === 0 ? (
            <EmptyState
              icon="bank"
              title="No fixed deposits in this year"
              description="Add each FD with its amount, rate and maturity date to get maturity reminders and the interest to account for."
            />
          ) : (
            <>
              <ul className="divide-y divide-slate-100 lg:hidden">
                {shown.map((f) => (
                  <li key={f.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900">{f.bank || `Receipt no. ${f.number}`}</p>
                        <p className="text-xs text-slate-500">
                          {f.bank && f.number ? `Receipt no. ${f.number} · ` : ""}
                          {f.payout === "cumulative" ? "interest added to F.D." : "interest paid into the bank"}
                          {fundName(f.fundId) ? ` · for ${fundName(f.fundId)}` : ""}
                        </p>
                      </div>
                      <span className="tabular font-semibold">{formatMoney(f.principal)}</span>
                    </div>
                    <p className="mt-1 text-sm text-slate-600">
                      {formatDate(f.startDate)} – {formatDate(f.maturityDate)}
                      {f.rate ? `, ${f.rate}%` : ""}
                      {isHeld(f) ? `, worth ${formatMoney(worth(f))}` : ""}
                    </p>
                    {stateOf(f)}
                    <div className="mt-1 flex flex-wrap gap-1">{buttons(f)}</div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto lg:block">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Bank / receipt no.</th>
                      <th className="num">Amount</th>
                      <th>Rate</th>
                      <th>Period</th>
                      <th>Fund</th>
                      <th className="num">Worth on {formatDate(valueDate)}</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((f) => (
                      <tr key={f.id} className={isHeld(f) ? "" : "text-slate-500"}>
                        <td>
                          <div className="font-medium text-slate-900">{f.bank || `Receipt no. ${f.number}`}</div>
                          <div className="text-xs text-slate-500">
                            {f.bank && f.number ? `Receipt no. ${f.number} · ` : ""}
                            {f.payout === "cumulative" ? "interest added to F.D." : "interest paid into the bank"}
                          </div>
                          {stateOf(f)}
                        </td>
                        <td className="num">{formatMoney(f.principal)}</td>
                        <td>{f.rate ? `${f.rate}%` : "—"}</td>
                        <td className="whitespace-nowrap text-sm">
                          {formatDate(f.startDate)} – {formatDate(f.maturityDate)}
                        </td>
                        <td className="text-sm">{fundName(f.fundId) || "—"}</td>
                        <td className="num">{isHeld(f) ? formatMoney(worth(f)) : "—"}</td>
                        <td className="w-px whitespace-nowrap">{buttons(f)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Section>
        <p className="text-xs text-slate-500">
          A new FD: Add expense, “Fixed Deposit”. An FD that ended and was paid out: press “Closed”. You enter what the bank
          paid once, and it goes to the deposit (“F.D. Closed”) and to the year&apos;s income (“{FD_INTEREST_HEAD}”). An FD the
          bank renewed with its interest: press “Renew”; no money came in, so nothing is entered in Money in &amp; out. Pressed one of
          them by mistake: “Open again” on its line.
        </p>
      </div>

      <Modal
        isOpen={fdForm !== null}
        onClose={() => setFdForm(null)}
        title={fdForm?.id ? "Edit fixed deposit" : "Add fixed deposit"}
        description={fdForm?.id ? undefined : "One the society already has. For a new one use Add expense, “Fixed Deposit”: that enters the payment, and the F.D. here too."}
        size="lg"
        unsaved={typed}
      >
        {fdForm && (
          <form onSubmit={saveFd} onChange={() => setTyped(true)} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Bank" htmlFor="fd-bank">
                <input id="fd-bank" className="input" value={fdForm.bank} onChange={(e) => setFdForm({ ...fdForm, bank: e.target.value })} />
              </Field>
              <Field label="Receipt no." htmlFor="fd-number" hint="Printed in the balance sheet, with the two dates.">
                <input id="fd-number" className="input" value={fdForm.number} onChange={(e) => setFdForm({ ...fdForm, number: e.target.value })} />
              </Field>
              <Field label="Amount (₹)" htmlFor="fd-principal" required>
                <input
                  id="fd-principal"
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={fdForm.principal}
                  onChange={(e) => setFdForm({ ...fdForm, principal: e.target.value })}
                />
              </Field>
              <Field label="Interest rate (% a year)" htmlFor="fd-rate" hint={highRateQuestion(Number(fdForm.rate) || 0) || "Without it no interest is worked out."}>
                <input
                  id="fd-rate"
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={fdForm.rate}
                  onChange={(e) => setFdForm({ ...fdForm, rate: e.target.value })}
                />
              </Field>
              <Field label="Start date" required>
                <DatePicker required value={fdForm.startDate} onChange={(v) => setFdForm({ ...fdForm, startDate: v })} />
              </Field>
              <Field label="Maturity date" required>
                <DatePicker required value={fdForm.maturityDate} onChange={(v) => setFdForm({ ...fdForm, maturityDate: v })} />
              </Field>
              <Field label="Where does the interest go?" htmlFor="fd-payout" required>
                <select
                  id="fd-payout"
                  className="input"
                  value={fdForm.payout}
                  onChange={(e) => setFdForm({ ...fdForm, payout: e.target.value as FdForm["payout"] })}
                >
                  <option value="">Choose…</option>
                  <option value="cumulative">It is added to the F.D. and comes at the end</option>
                  <option value="payout">It is paid into the bank account, e.g. every quarter</option>
                </select>
              </Field>
              <Field label="Held for fund" htmlFor="fd-fund" hint="Optional: the fund this FD invests.">
                <select
                  id="fd-fund"
                  className="input"
                  value={fdForm.fundId}
                  onChange={(e) => setFdForm({ ...fdForm, fundId: e.target.value })}
                >
                  <option value="">No particular fund</option>
                  <FundOptions funds={chart.funds} />
                </select>
              </Field>
              {editedFd?.status === "closed" &&
                (editedEnd && editedEnd.entries.length + editedEnd.journals.length > 0 ? (
                  <Field label="Ended on">
                    <p className="text-sm text-slate-600">
                      {fdForm.closedOn}. Entries were made with it: to change the date, go back, press “Open again” and enter it anew.
                    </p>
                  </Field>
                ) : (
                  <Field label="Ended on" required>
                    <DatePicker required value={fdForm.closedOn} onChange={(v) => setFdForm({ ...fdForm, closedOn: v })} />
                  </Field>
                ))}
            </div>
            <Field label="Notes" htmlFor="fd-note">
              <input id="fd-note" className="input" value={fdForm.note} onChange={(e) => setFdForm({ ...fdForm, note: e.target.value })} />
            </Field>
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setFdForm(null)}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      <Modal
        isOpen={renewing !== null}
        onClose={() => setRenewing(null)}
        title="Renew the F.D."
        description="The old F.D. is closed and the new one takes its place in the register."
        size="lg"
        unsaved={typed}
      >
        {renewing && range && (
          <div onChange={() => setTyped(true)}>
            <FdRenewalForm
              societyId={societyId}
              yearId={yearId}
              yearLabel={data.year?.year || ""}
              range={range}
              chart={chart}
              fds={held}
              fdId={renewing}
              journals={journals}
              counted={counted}
              opening={data.year?.openingBalances}
              byEmail={user?.email || ""}
              onBack={() => setRenewing(null)}
              onSaved={() => {
                setRenewing(null);
                setSaved("the F.D. is renewed");
                data.reload();
              }}
            />
          </div>
        )}
      </Modal>

      <Modal
        isOpen={closing !== null}
        onClose={() => setClosing(null)}
        title="The F.D. ended"
        description="The bank paid the money back, at the end or before."
        size="lg"
        unsaved={typed}
      >
        {closing && range && accounts && (
          <div onChange={() => setTyped(true)}>
            <FdClosingForm
              societyId={societyId}
              yearId={yearId}
              yearLabel={data.year?.year || ""}
              range={range}
              chart={chart}
              fd={closing}
              counted={counted.get(closing.id) || 0}
              entries={data.transactions}
              ownerId={ownerId || user?.uid || ""}
              byEmail={user?.email || ""}
              onBack={() => setClosing(null)}
              onSaved={(summary) => {
                setClosing(null);
                setSaved(summary);
                data.reload();
              }}
            />
          </div>
        )}
      </Modal>

      <Modal
        isOpen={entering}
        onClose={() => setEntering(false)}
        title={`F.D. interest of FY ${data.year?.year}`}
        description="Interest the bank added to the F.D.s. It is entered for each one, before tax."
        size="lg"
        unsaved={typed}
      >
        {entering && range && (
          <div onChange={() => setTyped(true)}>
            <FdInterestForm
              societyId={societyId}
              yearId={yearId}
              yearLabel={data.year?.year || ""}
              lastDay={range.end - DAY}
              lines={toEnter}
              chart={chart}
              byEmail={user?.email || ""}
              onBack={() => setEntering(false)}
              onSaved={(summary) => {
                setEntering(false);
                setSaved(summary);
                data.reload();
              }}
            />
          </div>
        )}
      </Modal>

      <Modal isOpen={reopening !== null} onClose={() => setReopening(null)} title="Open the F.D. again?" size="lg">
        {reopening && (
          <FdReopenForm
            societyId={societyId}
            yearId={yearId}
            fd={reopening}
            found={enteredWith(reopening)}
            elsewhere={endedIn(reopening)}
            onBack={() => setReopening(null)}
            onSaved={(summary) => {
              setReopening(null);
              setSaved(summary);
              data.reload();
            }}
          />
        )}
      </Modal>
      {saved && <SavedNote text={`Saved: ${saved}.`} onClose={() => setSaved("")} />}
    </div>
  );
}
