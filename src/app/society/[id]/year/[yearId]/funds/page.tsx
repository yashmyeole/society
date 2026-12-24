"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Modal } from "@/components/Modal";
import { DatePicker } from "@/components/DatePicker";
import { FdRenewalForm } from "@/components/FdRenewalForm";
import { Alert, Badge, EmptyState, Field, PageHeader, PageLoader, Section, StatCard } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import { type FixedDeposit, fdInterestBetween, fdValue } from "@/lib/accounts";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { formatDate, parseDDMMYYYY } from "@/lib/dateFormat";
import { formatMoney } from "@/lib/format";
import { getFinancialYearRange } from "@/lib/memberDues";
import { fileName } from "@/lib/tableExcel";
import { FD_INTEREST_HEAD } from "@/lib/transactionHeads";
import { type FileKind, saveTables } from "@/lib/reportFiles";
import { AutoDownload } from "@/components/AutoDownload";
import { chartFor, useAccounts } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

const footerClass = "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end";
const DAY = 86400000;

type FdForm = {
  id?: string;
  bank: string;
  number: string;
  principal: string;
  rate: string;
  startDate: string;
  maturityDate: string;
  payout: "cumulative" | "payout";
  fundId: string;
  note: string;
};

const blankFd: FdForm = {
  bank: "",
  number: "",
  principal: "",
  rate: "",
  startDate: "",
  maturityDate: "",
  payout: "cumulative",
  fundId: "",
  note: "",
};

export default function FundsPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { user } = useAuth();
  const { canEdit, canEditSociety } = useYearAccess();
  const accounts = useAccounts(data);
  const chart = chartFor(data);
  const [now] = useState(() => Date.now());
  const range = getFinancialYearRange(data.year?.year);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fdForm, setFdForm] = useState<FdForm | null>(null);
  const [closing, setClosing] = useState<{ fd: FixedDeposit; date: string } | null>(null);
  /** The deposit being renewed. */
  const [renewing, setRenewing] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);

  const yearEnd = range ? range.end - 1 : now;
  const valueDate = Math.min(now, yearEnd);
  const active = data.fds.filter((f) => f.status === "active");
  const shown = showClosed ? data.fds : active;
  const totalPrincipal = active.reduce((s, f) => s + f.principal, 0);
  const totalValue = active.reduce((s, f) => s + (f.payout === "cumulative" ? fdValue(f, valueDate) : f.principal), 0);
  const inBooks = accounts?.balances.get("investments")?.closing ?? 0;
  const maturing = active.filter((f) => f.maturityDate >= now && f.maturityDate - now <= 45 * DAY);
  const overdue = active.filter((f) => f.maturityDate < now);

  // Interest built up this year on cumulative deposits, not yet in the books.
  const accrual = useMemo(() => {
    if (!range) return [];
    const byTarget = new Map<string, number>();
    data.fds.forEach((f) => {
      // Closed or renewed in the year: its interest was entered then.
      if (f.status === "closed" && (f.closedOn || 0) < range.end) return;
      const amount = fdInterestBetween(f, range.start, range.end);
      if (amount <= 0) return;
      const target = f.fundId && chart.funds?.[f.fundId] ? `fund:${f.fundId}` : "inc:F.D.R. Interest";
      byTarget.set(target, Math.round(((byTarget.get(target) || 0) + amount) * 100) / 100);
    });
    return Array.from(byTarget.entries());
  }, [data.fds, range, chart]);
  const accrualTotal = accrual.reduce((s, [, v]) => s + v, 0);
  const accrualBooked = Object.values(data.year?.journals || {}).some((j) => j.preset === "fd-interest");

  const saveFd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fdForm) return;
    const principal = Number(fdForm.principal);
    const rate = Number(fdForm.rate);
    const start = parseDDMMYYYY(fdForm.startDate);
    const maturity = parseDDMMYYYY(fdForm.maturityDate);
    if ((!fdForm.bank.trim() && !fdForm.number.trim()) || !(principal > 0) || !(rate >= 0) || start === null || maturity === null) {
      setError("Enter the receipt number or the bank, the amount and both dates.");
      return;
    }
    if (maturity <= start) {
      setError("The maturity date must be after the start date.");
      return;
    }
    const id = fdForm.id || newKey(`societies/${societyId}/fds`);
    const before = data.fds.find((f) => f.id === id);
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
      closedOn: before?.closedOn ?? null,
    };
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`societies/${societyId}/fds/${id}`]: record },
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

  const closeFd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!closing) return;
    const date = parseDDMMYYYY(closing.date);
    if (date === null) {
      setError("Enter the date the deposit was closed.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        {
          [`societies/${societyId}/fds/${closing.fd.id}/status`]: "closed",
          [`societies/${societyId}/fds/${closing.fd.id}/closedOn`]: date,
        },
        {
          societyId,
          yearId,
          action: "update",
          entity: "fd",
          entityId: closing.fd.id,
          summary: `FD ${closing.fd.number || ""} ${closing.fd.bank} closed on ${formatDate(date)}`,
          before: { status: closing.fd.status },
          after: { status: "closed", closedOn: date },
        },
      );
      setClosing(null);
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

  const bookAccrual = async () => {
    if (!user || !range || !accrual.length) return;
    const id = newKey(`financialYears/${yearId}/journals`);
    const journal = {
      date: range.end - DAY,
      narration: `Interest built up on cumulative fixed deposits in FY ${data.year?.year} (estimate, quarterly compounding)`,
      preset: "fd-interest",
      reverseNextYear: false,
      lines: [
        { account: "investments", debit: Math.round(accrualTotal * 100) / 100, credit: 0 },
        ...accrual.map(([account, amount]) => ({ account, debit: 0, credit: amount })),
      ],
      createdAt: Date.now(),
      byEmail: user.email || "",
    };
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`financialYears/${yearId}/journals/${id}`]: journal },
        {
          societyId,
          yearId,
          action: "create",
          entity: "journal",
          entityId: id,
          summary: `Adjustment: FD interest built up ${formatMoney(accrualTotal)}`,
          after: journal,
        },
      );
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const exportExcel = (kind: FileKind = "excel") =>
    saveTables(kind, 
      [
        {
          sheet: "Funds",
          title: [data.society.name || "Society", `Funds – FY ${data.year?.year || ""}`],
          columns: [
            { header: "Fund", width: 34 },
            { header: "Opening", width: 16, money: true },
            { header: "Added", width: 16, money: true },
            { header: "Used", width: 16, money: true },
            { header: "Closing", width: 16, money: true },
          ],
          rows: (accounts?.funds || []).map((f) => [f.name, f.opening, f.added, f.used, f.closing]),
        },
        {
          sheet: "FD register",
          title: [data.society.name || "Society", "Fixed deposit register"],
          columns: [
            { header: "Bank", width: 22 },
            { header: "Receipt no.", width: 16 },
            { header: "Amount", width: 16, money: true },
            { header: "Rate %", width: 8 },
            { header: "From", width: 12 },
            { header: "Maturity", width: 12 },
            { header: "Interest", width: 12 },
            { header: "Fund", width: 22 },
            { header: `Value on ${formatDate(valueDate)}`, width: 18, money: true },
            { header: "Status", width: 14 },
          ],
          rows: data.fds.map((f) => [
            f.bank,
            f.number,
            f.principal,
            f.rate || null,
            formatDate(f.startDate),
            formatDate(f.maturityDate),
            f.payout === "cumulative" ? "Added to FD" : "Paid out",
            f.fundId ? chart.funds?.[f.fundId]?.name || "" : "",
            f.status === "active" ? (f.payout === "cumulative" ? fdValue(f, valueDate) : f.principal) : null,
            f.status === "active" ? "Active" : `Closed ${f.closedOn ? formatDate(f.closedOn) : ""}`,
          ]),
        },
      ],
      fileName("Funds and FDs", data.society.name || "society", data.year?.year || ""),
    );

  if (data.loading) return <div className="page"><PageLoader /></div>;
  if (data.error || !accounts) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error || "This financial year's dates couldn't be read."}</Alert>
      </div>
    );
  }

  const funds = accounts.funds;
  const fundName = (id?: string | null) => (id ? chart.funds?.[id]?.name || "—" : "—");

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
            {canEditSociety && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setError("");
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
            <Link href={`${base}/last-year#funds`} className="btn btn-ghost btn-sm">
              <Icon name="settings" /> Set up funds
            </Link>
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
            <div className="overflow-x-auto">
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
                      <td className="num text-out">{f.used ? formatMoney(f.used) : "—"}</td>
                      <td className="num font-semibold">{formatMoney(f.closing)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatCard label="Active deposits" value={formatMoney(totalPrincipal)} hint={`${active.length} FD${active.length === 1 ? "" : "s"}, amount put in`} />
          <StatCard
            label={`Worth on ${formatDate(valueDate)}`}
            value={formatMoney(totalValue)}
            hint="With interest added to cumulative FDs (estimate)"
          />
          <StatCard label="Investments in the books" value={formatMoney(inBooks)} hint="Balance sheet, fixed deposits" />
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
            bank made a new F.D. of the money, or “Closed” if it was paid out, and record the money received in Transactions.
          </Alert>
        )}
        {maturing.length > 0 && (
          <Alert tone="info" title="Maturing in the next 45 days">
            {maturing.map((f) => `${f.bank} ${f.number}: ${formatMoney(f.principal)} on ${formatDate(f.maturityDate)}`).join("; ")}.
          </Alert>
        )}
        {active.length > 0 && Math.abs(totalValue - inBooks) > 1 && Math.abs(totalPrincipal - inBooks) > 1 && (
          <Alert tone="warning" title="The register and the books differ">
            The register holds {formatMoney(totalPrincipal)} ({formatMoney(totalValue)} with interest), the books{" "}
            {formatMoney(inBooks)}. Check that every FD made or closed is entered in Transactions under “Fixed
            Deposit” / “F.D. Closed”, the investments in Last year&apos;s figures, and the interest added.
          </Alert>
        )}
        {accrual.length > 0 && canEdit && (
          <Alert
            tone="info"
            title={`${formatMoney(accrualTotal)} interest built up on cumulative FDs in FY ${data.year?.year}`}
            action={
              !accrualBooked && (
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={bookAccrual}>
                  Add as adjustment
                </button>
              )
            }
          >
            {accrualBooked
              ? "Already added as an adjustment. Compare with the bank's interest certificate and correct it in Adjustments if needed."
              : "The bank adds it to the deposit, so it isn't in Transactions. Add it to the year's income (or the FD's fund); then check it against the bank's interest certificate."}
          </Alert>
        )}

        <Section
          title="Fixed deposit register"
          actions={
            data.fds.some((f) => f.status === "closed") && (
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} />
                Show closed
              </label>
            )
          }
          flush
        >
          {shown.length === 0 ? (
            <EmptyState
              icon="bank"
              title="No fixed deposits"
              description="Add each FD with its amount, rate and maturity date to get maturity reminders and the interest to account for."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Bank / receipt no.</th>
                    <th className="num">Amount</th>
                    <th>Rate</th>
                    <th>Period</th>
                    <th>Fund</th>
                    <th className="num">Worth now</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((f) => (
                    <tr key={f.id} className={f.status === "closed" ? "text-slate-400" : ""}>
                      <td>
                        <div className="font-medium text-slate-900">{f.bank || `Receipt no. ${f.number}`}</div>
                        <div className="text-xs text-slate-500">
                          {f.bank && f.number ? `Receipt no. ${f.number} · ` : ""}{f.payout === "cumulative" ? "interest added to FD" : "interest paid out"}
                        </div>
                        {f.status === "closed" && <Badge tone="slate">Closed {f.closedOn ? formatDate(f.closedOn) : ""}</Badge>}
                      </td>
                      <td className="num">{formatMoney(f.principal)}</td>
                      <td>{f.rate ? `${f.rate}%` : "—"}</td>
                      <td className="whitespace-nowrap text-sm">
                        {formatDate(f.startDate)} – {formatDate(f.maturityDate)}
                      </td>
                      <td className="text-sm">{fundName(f.fundId)}</td>
                      <td className="num">
                        {f.status === "active"
                          ? formatMoney(f.payout === "cumulative" ? fdValue(f, valueDate) : f.principal)
                          : "—"}
                      </td>
                      <td className="w-px whitespace-nowrap">
                        {canEditSociety && (
                          <>
                            <button
                              type="button"
                              className="btn btn-ghost btn-icon btn-sm"
                              aria-label={`Edit FD ${f.number}`}
                              onClick={() => {
                                setError("");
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
                                });
                              }}
                            >
                              <Icon name="edit" />
                            </button>
                            {f.status === "active" && canEdit && range && f.startDate < range.end && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                aria-label={`Renew FD ${f.number}`}
                                onClick={() => setRenewing(f.id)}
                              >
                                Renew
                              </button>
                            )}
                            {f.status === "active" && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => {
                                  setError("");
                                  setClosing({ fd: f, date: formatDate(Math.min(f.maturityDate, now)) });
                                }}
                              >
                                Closed
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-danger-ghost btn-icon btn-sm"
                              aria-label={`Delete FD ${f.number}`}
                              onClick={() => deleteFd(f)}
                            >
                              <Icon name="trash" />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
        <p className="text-xs text-slate-500">
          Money moved into an FD is entered in Transactions as an expense under “Fixed Deposit”; money received when it
          closes as income under “F.D. Closed” (the amount put in) and “{FD_INTEREST_HEAD}” (the interest). The amount
          put in goes to investments, the interest to the year&apos;s income. An FD the bank renewed with its interest:
          press “Renew”; no money came in, so nothing is entered in Transactions.
        </p>
      </div>

      <Modal
        isOpen={fdForm !== null}
        onClose={() => setFdForm(null)}
        title={fdForm?.id ? "Edit fixed deposit" : "Add fixed deposit"}
        size="lg"
      >
        {fdForm && (
          <form onSubmit={saveFd} className="space-y-4">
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
              <Field label="Interest rate (% a year)" htmlFor="fd-rate" hint="Without it no interest is worked out.">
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
              <Field label="Interest" htmlFor="fd-payout">
                <select
                  id="fd-payout"
                  className="input"
                  value={fdForm.payout}
                  onChange={(e) => setFdForm({ ...fdForm, payout: e.target.value as FdForm["payout"] })}
                >
                  <option value="cumulative">Added to the FD (cumulative)</option>
                  <option value="payout">Paid out to the bank account</option>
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
                  {Object.entries(chart.funds || {}).map(([id, f]) => (
                    <option key={id} value={id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </Field>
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
      >
        {renewing && range && (
          <FdRenewalForm
            societyId={societyId}
            yearId={yearId}
            yearLabel={data.year?.year || ""}
            range={range}
            chart={chart}
            fds={active}
            fdId={renewing}
            journals={data.year?.journals}
            byEmail={user?.email || ""}
            onBack={() => setRenewing(null)}
            onSaved={() => {
              setRenewing(null);
              data.reload();
            }}
          />
        )}
      </Modal>

      <Modal
        isOpen={closing !== null}
        onClose={() => setClosing(null)}
        title="FD closed"
        description="Mark the deposit as closed (matured or broken). Enter the money received in Transactions: the amount put in under “F.D. Closed” and the interest under “F.D. Interest Received”."
      >
        {closing && (
          <form onSubmit={closeFd} className="space-y-4">
            <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              {closing.fd.bank} {closing.fd.number} · {formatMoney(closing.fd.principal)} · matures{" "}
              {formatDate(closing.fd.maturityDate)}
            </p>
            <Field label="Closed on" required>
              <DatePicker required value={closing.date} onChange={(v) => setClosing({ ...closing, date: v })} />
            </Field>
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setClosing(null)}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Saving…" : "Mark closed"}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
