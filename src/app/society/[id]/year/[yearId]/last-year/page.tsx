"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { BankAccountDialog } from "@/components/BankAccountDialog";
import { Icon } from "@/components/Icon";
import { LastYearDialog } from "@/components/LastYearDialog";
import { LastYearSheetDialog } from "@/components/LastYearSheetDialog";
import { Modal } from "@/components/Modal";
import { type OpeningDue, type OwnDuesItem, OpeningDuesDialog } from "@/components/OpeningDuesDialog";
import { Alert, Badge, Field, PageHeader, PageLoader, Section } from "@/components/ui";
import { useAuth } from "@/context/AuthContext";
import { useYearAccess } from "@/context/SocietyAccess";
import {
  ACCRUAL_ACCOUNTS,
  type ChartConfig,
  type OpeningBalanceItem,
  type UnpaidItem,
  WRITTEN_BACK,
  WRITTEN_BACK_PRESET,
  accountChoices,
  accountInfo,
  closingAsOpening,
  depositLabel,
  depositsInBooks,
  hasBooks,
  isDebitNature,
  isFixedAsset,
  openingBookDifferences,
  openingDifferences,
} from "@/lib/accounts";
import { duesInOneAmount } from "@/lib/membersContribution";
import { PREVIOUS_DUES_HEAD } from "@/lib/transactionHeads";
import { assetRegister, fixedAssets, ratesChangedSince, ratesOf } from "@/lib/assets";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { isBadDebts } from "@/lib/badDebts";
import { bankAccounts, bankAccountsOf, bankBalances, bankLedger, bankOpeningPath, bankOpenings, openingsFromLastYear } from "@/lib/banks";
import { cashBalances } from "@/lib/cash";
import { formatDate } from "@/lib/dateFormat";
import { READY_DUES, duesKind } from "@/lib/duesKinds";
import { type StatementsInput, lastYearHeads, typedLastYear, yearLabelBefore } from "@/lib/finalStatements";
import { formatMoney, formatMoneyShort } from "@/lib/format";
import { STANDARD_FUNDS, isSurplusName, lastYearSheet, savedSurplus, sheetTotals, surplusBalance } from "@/lib/lastYearSheet";
import {
  formatMemberLocation,
  getFinancialYearRange,
  hasAnyDemand,
  membersCarriedForward,
  membersOnFirstDay,
  orderMembersByFlat,
} from "@/lib/memberDues";
import { chartFor, useAccounts, usePreviousAccounts, usePreviousStatements } from "@/lib/useAccounts";
import { useYearData } from "@/lib/useYearData";

const footerClass = "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end";
const unique = (list: string[]) => Array.from(new Set(list.filter(Boolean)));

/** "Maintenance ₹900.00, Shed ₹300.00": what the members' list says the dues are for. */
function kindsInList(list: OpeningDue[]): string {
  const totals = new Map<string, { name: string; amount: number }>();
  list.forEach((m) => {
    if (!(m.opening > 0)) return;
    (m.parts.length ? m.parts : [{ name: "", amount: m.opening }]).forEach((p) => {
      const kind = duesKind(p.name);
      const total = totals.get(kind) || { name: p.name || "not said for what", amount: 0 };
      totals.set(kind, { ...total, amount: total.amount + p.amount });
    });
  });
  if (!Array.from(totals.keys()).some(Boolean)) return "";
  return Array.from(totals.values(), (t) => `${t.name} ${formatMoney(t.amount)}`).join(", ");
}

/**
 * Everything a year takes from the one before it: that year's balance sheet
 * (this year's opening balances), its income and expenditure, and what each
 * member owed. With them, what the balance sheet is made of: share capital,
 * funds and the society's other items.
 */
export default function LastYearPage() {
  const params = useParams();
  const societyId = params.id as string;
  const yearId = params.yearId as string;
  const base = `/society/${societyId}/year/${yearId}`;
  const data = useYearData(societyId, yearId);
  const { user } = useAuth();
  const { canEdit, canEditSociety, ownerId } = useYearAccess();
  const accounts = useAccounts(data);
  const previous = usePreviousAccounts(data);
  const previousMembers = usePreviousStatements(data);
  const chart: ChartConfig = data.chart;
  const locked = !!data.year?.lock;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const range = getFinancialYearRange(data.year?.year);

  // A link to one part of the page (…/last-year#funds), once there is something to scroll to.
  const arrived = useRef(false);
  useEffect(() => {
    if (!data.ready || arrived.current) return;
    arrived.current = true;
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView();
  }, [data.ready]);

  const choices = useMemo(() => accountChoices(chart), [chart]);

  // ---- last year's income and expenditure ----------------------------------------
  const [typing, setTyping] = useState<"sheet" | "income" | null>(null);
  const [addingBank, setAddingBank] = useState(false);
  /** The members' list can be opened from the balance sheet form too, on top of it. */
  const [typingDues, setTypingDues] = useState(false);
  const yearChart = chartFor(data);
  const statementsInput = useMemo<StatementsInput | null>(
    () =>
      accounts && data.year
        ? {
            accounts,
            previous: data.previousYear && previous ? { label: data.previousYear.year, accounts: previous } : null,
            year: data.year,
            transactions: data.transactions,
            statements: data.statements,
            demands: data.demands,
            chart: yearChart,
            members: data.members,
          }
        : null,
    [accounts, previous, data.previousYear, data.year, data.transactions, data.statements, data.demands, data.members, yearChart],
  );

  // ---- share capital the bye-laws allow ------------------------------------------
  const [capitalForm, setCapitalForm] = useState<{ shares: string; shareValue: string } | null>(null);
  const saveCapital = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!capitalForm) return;
    const shares = Math.round(Number(capitalForm.shares) || 0);
    const shareValue = Math.round((Number(capitalForm.shareValue) || 0) * 100) / 100;
    if (shares < 0 || shareValue < 0 || (shares > 0) !== (shareValue > 0)) {
      setError("Enter both the number of shares and the value of one share, or leave both empty.");
      return;
    }
    const before = chart.capital || null;
    const after = shares > 0 ? { shares, shareValue } : null;
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`societies/${societyId}/accounts/capital`]: after },
        {
          societyId,
          yearId,
          action: "update",
          entity: "accounts",
          entityId: "capital",
          summary: after
            ? `Authorised share capital: ${shares} shares of ${formatMoneyShort(shareValue)} each`
            : "Authorised share capital removed",
          before,
          after,
        },
      );
      setCapitalForm(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // ---- funds and other accounts ----------------------------------------------
  const [accountForm, setAccountForm] = useState<{
    kind: "fund" | "custom";
    id?: string;
    name: string;
    side: "asset" | "liability";
  } | null>(null);

  const saveAccount = async (e?: React.FormEvent, preset?: { name: string; kind: string }) => {
    e?.preventDefault();
    const form = preset ? { kind: "fund" as const, name: preset.name, side: "liability" as const } : accountForm;
    if (!form || !form.name.trim()) {
      setError("Enter a name.");
      return;
    }
    const isFund = form.kind === "fund";
    if (!preset && !accountForm?.id && isSurplusName(form.name)) {
      setError("The Income & Expenditure A/c has its own lines: enter it in the balance sheet at the top of this page.");
      return;
    }
    const id = (form as { id?: string }).id || newKey(`societies/${societyId}/accounts/${isFund ? "funds" : "custom"}`);
    const path = `societies/${societyId}/accounts/${isFund ? "funds" : "custom"}/${id}`;
    const existing = isFund ? chart.funds?.[id] : chart.custom?.[id];
    const renamed =
      !isFund && existing && existing.name !== form.name.trim() && accountInfo(`custom:${id}`, chart).group === "Current liabilities";
    const record = isFund
      ? { ...(existing || {}), name: form.name.trim(), kind: preset?.kind || (existing as { kind?: string })?.kind || "other", createdAt: existing?.createdAt || Date.now() }
      : {
          ...(existing || {}),
          name: form.name.trim(),
          side: form.side,
          // Payments of an unpaid amount were entered under the name it had.
          ...(renamed ? { names: unique([...(chart.custom?.[id]?.names || []), existing?.name || ""]) } : {}),
          createdAt: existing?.createdAt || Date.now(),
        };
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [path]: record },
        {
          societyId,
          yearId,
          action: existing ? "update" : "create",
          entity: "accounts",
          entityId: id,
          summary: `${existing ? "Renamed" : "Added"} ${isFund ? "fund" : form.side === "asset" ? "asset account" : "liability account"} ${record.name}`,
          before: existing || null,
          after: record,
        },
      );
      setAccountForm(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const usedIn = (account: string) => {
    const where: string[] = [];
    Object.values(chart.heads || {}).forEach((v) => v === account && where.push("a head"));
    Object.values(data.year?.openingBalances || {}).forEach((o) => o.account === account && where.push("opening balances"));
    Object.values(data.year?.journals || {}).forEach(
      (j) => (j.lines || []).some((l) => l.account === account) && where.push("an adjustment"),
    );
    if ((accounts?.balances.get(account)?.closing || 0) !== 0) where.push("this year's books");
    return unique(where);
  };

  const removeAccount = async (kind: "fund" | "custom", id: string) => {
    const account = `${kind}:${id}`;
    const name = accountInfo(account, chart).name;
    const where = usedIn(account);
    if (where.length) {
      alert(`${name} is used in ${where.join(", ")}. Move those to another account first.`);
      return;
    }
    if (!window.confirm(`Remove ${name}?`)) return;
    try {
      await saveChanges(
        { [`societies/${societyId}/accounts/${kind === "fund" ? "funds" : "custom"}/${id}`]: null },
        {
          societyId,
          yearId,
          action: "delete",
          entity: "accounts",
          entityId: id,
          summary: `Removed ${kind === "fund" ? "fund" : "account"} ${name}`,
          before: kind === "fund" ? chart.funds?.[id] : chart.custom?.[id],
        },
      );
      data.reload();
    } catch (err) {
      alert(saveErrorMessage(err));
    }
  };

  // ---- opening balances --------------------------------------------------------
  const sheet = useMemo(() => {
    const openings = bankOpenings(data.year);
    return lastYearSheet({
      chart,
      banks: bankAccountsOf(yearChart, data.transactions, openings),
      openings,
      cashOpening: Number(data.year?.cashOpeningBalance) || 0,
      items: data.year?.openingBalances,
      rates: ratesOf(yearChart, data.year, data.previousYear),
    });
  }, [chart, yearChart, data.year, data.previousYear, data.transactions]);
  const openingItems = sheet.filter((l) => l.itemId);
  const [openingForm, setOpeningForm] = useState<{
    id?: string;
    account: string;
    amount: string;
    head: string;
    note: string;
  } | null>(null);

  const saveOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openingForm) return;
    const amount = Number(openingForm.amount);
    if (!openingForm.account || !(Math.abs(amount) > 0)) {
      setError("Choose the account and enter the amount.");
      return;
    }
    const accrual = (ACCRUAL_ACCOUNTS as readonly string[]).includes(openingForm.account);
    const id = openingForm.id || newKey(`financialYears/${yearId}/openingBalances`);
    const record: OpeningBalanceItem = {
      account: openingForm.account,
      amount: Math.round(amount * 100) / 100,
      head: accrual && openingForm.head ? openingForm.head : null,
      note: openingForm.note.trim(),
    };
    const before = data.year?.openingBalances?.[id] || null;
    setBusy(true);
    setError("");
    try {
      await saveChanges(
        { [`financialYears/${yearId}/openingBalances/${id}`]: record },
        {
          societyId,
          yearId,
          action: before ? "update" : "create",
          entity: "opening",
          entityId: id,
          summary: `Opening balance ${accountInfo(record.account, chart).name}${record.note ? ` (${record.note})` : ""}: ${formatMoney(record.amount)}`,
          before,
          after: record,
        },
      );
      setOpeningForm(null);
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const removeOpening = async (id: string) => {
    const item = data.year?.openingBalances?.[id];
    if (!item || !window.confirm(`Remove the opening balance of ${accountInfo(item.account, chart).name}?`)) return;
    try {
      await saveChanges(
        { [`financialYears/${yearId}/openingBalances/${id}`]: null },
        {
          societyId,
          yearId,
          action: "delete",
          entity: "opening",
          entityId: id,
          summary: `Removed opening balance ${accountInfo(item.account, chart).name}: ${formatMoney(Number(item.amount) || 0)}`,
          before: item,
        },
      );
      data.reload();
    } catch (err) {
      alert(saveErrorMessage(err));
    }
  };

  // ---- last year's unpaid bills and provisions --------------------------------------
  const unpaid = accounts?.unpaid || [];
  /** The adjustments that wrote one of them back. */
  const writtenBackBy = (item: UnpaidItem) =>
    Object.entries(data.year?.journals || {}).filter(
      ([, j]) =>
        j.preset === WRITTEN_BACK_PRESET &&
        (j.lines || []).some((l) => l.account === item.account && (l.head || null) === item.for && Number(l.debit) > 0),
    );
  const changeUnpaid = async (updates: Record<string, unknown>, action: "create" | "delete", summary: string, id: string) => {
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, { societyId, yearId, action, entity: "journal", entityId: id, summary });
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  const writeBack = (item: UnpaidItem) => {
    if (!user || !range || !accounts) return;
    const amount = formatMoney(item.left);
    const ok = window.confirm(
      `${item.head}: ${amount} needn't be paid any more?\n\n` +
        `It is taken out of the balance sheet and counted as income of this year, under “${accountInfo(WRITTEN_BACK).name}”. You can undo this.`,
    );
    if (!ok) return;
    const path = `financialYears/${yearId}/journals`;
    const id = newKey(path);
    changeUnpaid(
      {
        [`${path}/${id}`]: {
          date: accounts.yearOver ? range.end - 86400000 : Date.now(),
          narration: `${item.head} of last year not payable any more, written back`,
          lines: [
            { account: item.account, debit: item.left, credit: 0, ...(item.for ? { head: item.for } : {}) },
            { account: WRITTEN_BACK, debit: 0, credit: item.left },
          ],
          preset: WRITTEN_BACK_PRESET,
          reverseNextYear: false,
          createdAt: Date.now(),
          byEmail: user.email || "",
        },
      },
      "create",
      `${item.head} of last year: ${amount} not payable any more, written back`,
      id,
    );
  };
  const undoWriteBack = (item: UnpaidItem) => {
    const written = writtenBackBy(item);
    if (!written.length || !window.confirm(`${item.head}: put the amount back in the balance sheet as still to be paid?`)) return;
    changeUnpaid(
      Object.fromEntries(written.map(([id]) => [`financialYears/${yearId}/journals/${id}`, null])),
      "delete",
      `${item.head} of last year: payable again`,
      written[0][0],
    );
  };

  /**
   * What last year's own books closed with: the opening items, and the cash
   * and bank balances that aren't the same here.
   */
  const forward = useMemo(() => {
    const last = data.previousYear;
    if (!previous || !last) return null;
    const openings = bankOpenings(data.year);
    const lastBanks = openingsFromLastYear(openings, bankBalances(data.previousTransactions, bankOpenings(last)));
    const money = [
      {
        name: "Cash in hand",
        path: `financialYears/${yearId}/cashOpeningBalance`,
        now: Number(data.year?.cashOpeningBalance) || 0,
        last: cashBalances(data.previousTransactions, { cash: last.cashOpeningBalance }).cash,
      },
      ...Object.entries(lastBanks).map(([id, amount]) => ({
        name: accountInfo(bankLedger(id), chart).name,
        path: bankOpeningPath(yearId, id),
        now: openings[id] || 0,
        last: amount,
      })),
    ].filter((m) => Math.abs(m.last - m.now) > 0.004 && (hasBooks(previous) || m.last));
    // Without last year's charges every payment would look like an advance: then the list is left alone.
    const carried =
      previousMembers && hasAnyDemand(previousMembers.demands)
        ? membersCarriedForward(data.members, data.year?.year, previousMembers.statements, previousMembers.demands)
        : null;
    const all = Object.entries(carried?.dues || {});
    const members = all.filter(([id, d]) => Math.abs((data.statements.get(id)?.openingDue || 0) - (d.openingDue || 0)) > 0.004);
    // The same amount, but what it is for isn't known here yet.
    const kinds = all.filter((entry) => !members.includes(entry) && entry[1].openingParts && !data.statements.get(entry[0])?.openingParts);
    return { items: closingAsOpening(previous, last.journals), money, members, kinds, carried };
  }, [previous, previousMembers, data.previousYear, data.previousTransactions, data.year, data.members, data.statements, chart, yearId]);
  /** Depreciation not charged yet last year: its assets would come forward at too high a value. */
  const undepreciated = useMemo(() => {
    if (!previous?.yearOver || !data.previousYear) return [];
    const lastChart = chartFor(data, "previous");
    return assetRegister(previous, lastChart, ratesOf(lastChart, data.previousYear)).filter((a) => a.worked > 0 && a.depreciation < 0.005);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the chart comes from these
  }, [previous, data.previousYear, data.chart]);
  /** Accounts that didn't start the year with what last year's books closed with. */
  const differences = useMemo(
    // Only when last year's books are kept here and it is over: until then it has no closing balances.
    () =>
      hasBooks(previous) && previous.yearOver && accounts
        ? [
            ...openingBookDifferences(previous, accounts, chart).filter((d) => d.account !== "members"),
            ...openingDifferences(previous, data.year?.openingBalances, chart),
          ]
        : [],
    [previous, accounts, data.year, chart],
  );

  const bringForward = async () => {
    if (!data.previousYear || !forward) return;
    const { items, money, members: owing, kinds, carried } = forward;
    const label = `FY ${data.previousYear.year}`;
    // Once this year's depreciation is charged, its rates are its own.
    const newRates = data.year?.journals?.depreciation ? [] : ratesChangedSince(yearChart, data.year, data.previousYear);
    // With them the Income & Expenditure A/c, if it was typed: last year's books give it.
    const entered = Object.keys(data.year?.openingBalances || {}).length;
    const questions = [
      ...(previous && !previous.yearOver
        ? [`${label} isn't over yet: its balances as on today are copied. Bring them forward again after its last day.`]
        : []),
      ...(entered && items.length
        ? [`Replace the ${entered} balance${entered === 1 ? "" : "s"} entered here with ${label}'s ${previous?.yearOver ? "closing " : ""}balances?`]
        : []),
      ...(money.some((m) => m.now)
        ? [`These change too:\n${money.map((m) => `${m.name}: ${formatMoney(m.now)} → ${formatMoney(m.last)}`).join("\n")}`]
        : []),
      ...(owing.length && carried
        ? [
            `What ${owing.length} member${owing.length === 1 ? "" : "s"} owed or had paid ahead changes too. All members then: owed ${formatMoney(carried.arrears)}, in advance ${formatMoney(carried.advance)}.`,
          ]
        : []),
      ...(newRates.length
        ? [`The depreciation rates become last year's too:\n${newRates.map((r) => `${r.name}: ${r.now}% → ${r.last}%`).join("\n")}`]
        : []),
    ];
    if (questions.length && !window.confirm(questions.join("\n\n"))) return;
    const updates: Record<string, unknown> = Object.fromEntries(money.map((m) => [m.path, m.last]));
    newRates.forEach((r) => {
      updates[`financialYears/${yearId}/depreciationRates/${r.account}`] = r.last;
    });
    if (items.length) {
      const path = `financialYears/${yearId}/openingBalances`;
      updates[path] = Object.fromEntries(items.map((item) => [newKey(path), item]));
    }
    [...owing, ...kinds].forEach(([memberId, d]) => {
      updates[`financialYears/${yearId}/memberDues/${memberId}/openingDue`] = d.openingDue;
      updates[`financialYears/${yearId}/memberDues/${memberId}/openingInterest`] = d.openingInterest;
      updates[`financialYears/${yearId}/memberDues/${memberId}/openingParts`] = d.openingParts || null;
    });
    if (!Object.keys(updates).length) return;
    const names = (key: "now" | "last") => Object.fromEntries(money.map((m) => [m.name, m[key]]));
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "update",
        entity: "opening",
        entityId: yearId,
        summary: `Balance sheet brought forward from ${label} (${items.length + money.length} balances${
          owing.length ? `, ${owing.length} member${owing.length === 1 ? "" : "s"}` : ""
        })`,
        before: { openingBalances: data.year?.openingBalances || null, ...names("now") },
        after: { openingBalances: items, ...names("last") },
      });
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  // ---- members' dues -------------------------------------------------------------
  const openingDues = useMemo<OpeningDue[]>(() => {
    const listed = new Set(membersOnFirstDay(data.members, data.year?.year).map((m) => m.id));
    return orderMembersByFlat(data.members)
      .map((m) => ({
        memberId: m.id,
        flat: formatMemberLocation(m),
        name: m.name,
        opening: Math.round((data.statements.get(m.id)?.openingDue || 0) * 100) / 100,
        parts: data.statements.get(m.id)?.openingParts || [],
      }))
      .filter((m) => listed.has(m.memberId) || m.opening);
  }, [data.members, data.statements, data.year]);

  const bringMembersForward = async () => {
    if (!data.previousYear || !previousMembers) return;
    const label = `FY ${data.previousYear.year}`;
    if (!hasAnyDemand(previousMembers.demands)) {
      alert(`No demands are set for ${label}. Add them there first (Bills → Charges & interest), otherwise every payment would look like an advance.`);
      return;
    }
    const { dues, count, arrears, advance, interest } = membersCarriedForward(
      data.members,
      data.year?.year,
      previousMembers.statements,
      previousMembers.demands,
    );
    if (!count) {
      alert("No members to update.");
      return;
    }
    const ok = window.confirm(
      `Start this year with what each member's account closed with in ${label}?\n\n` +
        `${count} members\nOwed: ${formatMoney(arrears)}${interest > 0 ? ` (of which interest ${formatMoney(interest)})` : ""}\n` +
        `Paid in advance: ${formatMoney(advance)}\n\nThis replaces what is entered for these members now.`,
    );
    if (!ok) return;
    const updates: Record<string, unknown> = {};
    Object.entries(dues).forEach(([memberId, d]) => {
      updates[`financialYears/${yearId}/memberDues/${memberId}/openingDue`] = d.openingDue;
      updates[`financialYears/${yearId}/memberDues/${memberId}/openingInterest`] = d.openingInterest;
      updates[`financialYears/${yearId}/memberDues/${memberId}/openingParts`] = d.openingParts || null;
    });
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "update",
        entity: "opening",
        summary: `Opening balances of ${count} members brought forward from ${label}: arrears ${formatMoney(arrears)}, advance ${formatMoney(advance)}`,
      });
      data.reload();
    } catch (err) {
      setError(saveErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!data.ready && !data.error) return <div className="page"><PageLoader /></div>;
  if (data.error || !accounts || !statementsInput || !range) {
    return (
      <div className="page">
        <Alert tone="danger">{data.error || "This financial year's dates couldn't be read."}</Alert>
      </div>
    );
  }

  const members = {
    dues: openingDues.reduce((s, m) => s + Math.max(m.opening, 0), 0),
    advances: openingDues.reduce((s, m) => s - Math.min(m.opening, 0), 0),
    kinds: kindsInList(openingDues),
  };
  const owing = openingDues.filter((m) => m.opening > 0).length;
  const ahead = openingDues.filter((m) => m.opening < 0).length;
  const surplus = savedSurplus(data.year?.openingBalances);
  const surplusTyped = surplusBalance(surplus);
  const totals = sheetTotals(sheet, members, surplusTyped);
  /** Added as an item of its own when this account couldn't be typed: the form moves it. */
  const ownSurplus = surplusTyped === null ? sheet.find((l) => l.surplus && l.amount) : undefined;
  /** What members owe, added as one amount: the members' list takes its place. */
  const duesItems = sheet.filter((l) => l.dues && l.amount && l.itemId);
  const ownDues: OwnDuesItem[] = Array.from(new Set(duesItems.map((l) => l.account)), (account) => {
    const items = duesItems.filter((l) => l.account === account);
    return { name: items[0].label, amount: items.reduce((s, l) => s + l.amount, 0), itemIds: items.map((l) => l.itemId as string) };
  });
  /** Kinds of dues to choose from: this year's charges, then the usual ones. */
  const duesNames = [...data.demands.map((h) => h.name), ...READY_DUES].filter(
    (name, i, all) => duesKind(name) && all.findIndex((n) => duesKind(n) === duesKind(name)) === i,
  );
  /** … and what has come in of it, under “Previous Year Member Dues”. */
  const ownDuesNow = accounts ? duesInOneAmount(accounts) : null;
  const assetRates = ratesOf(yearChart, data.year, data.previousYear);
  const firstDay = formatDate(range.start);
  const lastDay = formatDate(range.start - 1);
  const lastYear = data.previousYear?.year || yearLabelBefore(data.year?.year || "");
  // Last year's own books give its figures when it is kept here.
  const lastYearInApp = hasBooks(previous);
  const typed = typedLastYear(data.year?.lastYearFigures);
  const lastYearTyped = typed.income.length + typed.expenditure.length;
  const typedTotal = (side: "income" | "expenditure") => formatMoney(typed[side].reduce((s, l) => s + l.amount, 0));
  const sheetEntered = surplusTyped !== null || openingItems.length > 0 || sheet.some((l) => l.amount);
  const lastMembers = previous?.balances.get("members")?.closing || 0;
  const membersDiffer = lastYearInApp && previous.yearOver && Math.abs(lastMembers - (members.dues - members.advances)) > 0.004;
  /** Heads an amount outstanding or paid in advance can be for. */
  const heads = lastYearHeads(statementsInput);
  const accrualHeads = {
    expenditure: heads.expenditure.filter((h) => h !== "Depreciation" && !h.startsWith("Transfer to ") && !isBadDebts(h)),
    income: heads.income,
  };
  const authorised = Number(chart.capital?.shares) > 0 && Number(chart.capital?.shareValue) > 0 ? chart.capital : null;

  const saved = () => {
    setTyping(null);
    data.reload();
  };
  const openSheet = () => {
    setError("");
    setTyping("sheet");
  };
  const forwardButton = (primary: boolean) =>
    canEdit &&
    forward &&
    forward.items.length + forward.money.length + forward.members.length + forward.kinds.length > 0 && (
      <button type="button" className={`btn btn-sm ${primary ? "btn-primary" : "btn-secondary"}`} disabled={busy} onClick={bringForward}>
        <Icon name="swap" /> Bring forward from FY {data.previousYear?.year}
      </button>
    );
  const openItem = (itemId: string) => {
    const item = data.year?.openingBalances?.[itemId];
    if (!item) return;
    setError("");
    setOpeningForm({ id: itemId, account: item.account, amount: String(item.amount), head: item.head || "", note: item.note || "" });
  };
  /** The item of the outstanding expenses that isn't for one expense. */
  const notSplit = openingItems.find((l) => l.account === "payables" && !l.head)?.itemId;
  /** What can be done about an unpaid bill or provision of last year. */
  const unpaidActions = (item: UnpaidItem) => (
    <>
      {item.left > 0.004 && (
        <>
          <Link href={`${base}/transactions?add=expense&head=${encodeURIComponent(item.head)}`} className="btn btn-secondary btn-sm">
            Enter payment
          </Link>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => writeBack(item)}>
            Not payable
          </button>
        </>
      )}
      {writtenBackBy(item).length > 0 && (
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => undoWriteBack(item)}>
          Undo “Not payable”
        </button>
      )}
    </>
  );
  /** One line of the balance sheet. `edit`: a figure that isn't an item of its own opens its form. */
  const row = (
    key: string,
    name: string,
    note: React.ReactNode,
    side: "liabilities" | "assets",
    amount: number,
    { itemId, edit }: { itemId?: string; edit?: () => void } = {},
  ) => (
    <tr key={key}>
      <td>{name}</td>
      <td className="text-sm text-slate-500">{note || "—"}</td>
      <td className="num">{side === "liabilities" ? formatMoney(amount) : ""}</td>
      <td className="num">{side === "assets" ? formatMoney(amount) : ""}</td>
      <td className="w-px whitespace-nowrap">
        {edit && canEdit && (
          <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`Edit ${name}`} onClick={edit}>
            <Icon name="edit" />
          </button>
        )}
        {itemId && canEdit && (
          <>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              aria-label={`Edit ${name}`}
              onClick={() => openItem(itemId)}
            >
              <Icon name="edit" />
            </button>
            <button
              type="button"
              className="btn btn-danger-ghost btn-icon btn-sm"
              aria-label={`Remove ${name}`}
              onClick={() => removeOpening(itemId)}
            >
              <Icon name="trash" />
            </button>
          </>
        )}
      </td>
    </tr>
  );
  /** The fixed deposits behind the investments, by receipt. */
  const deposits = depositsInBooks(
    data.fds,
    range.start - 1,
    sheet.reduce((s, l) => (l.account === "investments" ? s + l.amount : s), 0),
  );
  const sheetRows = (side: "liabilities" | "assets") =>
    sheet
      .filter((l) => l.side === side && (l.itemId || l.amount || l.account === "cash" || l.bankId))
      .map((l) =>
        row(
          l.id,
          l.label,
          l.account === "cash" || l.bankId
            ? "also the opening balance in Cash & bank"
            : l.account === "investments" && deposits
              ? [...deposits.items.map((i) => depositLabel(i.fd)), deposits.rest ? `${formatMoney(deposits.rest)} not listed by receipt` : ""]
                  .filter(Boolean)
                  .join(" · ")
              : [l.note, l.head && !l.named ? `for ${accountInfo(l.head, chart).name}` : ""].filter(Boolean).join(" · "),
          side,
          l.amount,
          { itemId: l.itemId },
        ),
      );
  const surplusRow = () => {
    const kind = totals.surplus < 0 ? "deficit" : "surplus";
    const note =
      surplusTyped === null
        ? `${kind} so far: the difference, worked out`
        : [
            `as per last balance sheet ${formatMoney(surplus.last || 0)}`,
            surplus.year ? `${surplus.year < 0 ? "less deficit" : "add surplus"} of the year ${formatMoney(Math.abs(surplus.year))}` : "",
          ]
            .filter(Boolean)
            .join(", ");
    return row("surplus", "Income & Expenditure A/c", note, totals.surplus < 0 ? "assets" : "liabilities", Math.abs(totals.surplus), { edit: openSheet });
  };
  const gap = Math.abs(totals.difference) > 0.004 ? totals.difference : 0;
  const gapRow = () =>
    row("gap", "Difference in opening balances", "the two sides don't agree yet", gap > 0 ? "liabilities" : "assets", Math.abs(gap));
  const bothSides = formatMoney(Math.max(totals.liabilities, totals.assets));
  const editDues = openingDues.length > 0 ? () => setTypingDues(true) : undefined;

  return (
    <div className="page">
      <PageHeader
        title="Last year's figures"
        description={
          lastYearInApp
            ? `What this year takes from ${lastYear}. That year is kept in the app, so its figures are brought forward and needn't be typed. The society's share capital, funds and other items are here too.`
            : `What this year takes from ${lastYear}, copied once from that year's printed accounts. The society's share capital, funds and other items are here too.`
        }
        actions={
          <Link href={`${base}/accounts`} className="btn btn-primary">
            <Icon name="chart" /> See final accounts
          </Link>
        }
      />
      <div className="space-y-6">
        {error && <Alert tone="danger">{error}</Alert>}
        {locked && (
          <Alert tone="info" title="This year is locked">
            Its figures stay as they were locked. Share capital, funds and other items changed here apply to unlocked years.
          </Alert>
        )}

        {/* Last year's balance sheet: this year's opening balances */}
        <Section
          title={`Balance sheet of ${lastYear}`}
          description={`As on ${lastDay}. What last year closed with is what this year starts with, so these are the “last year” column of the balance sheet and also the opening balances of this year's books.`}
          actions={
            canEdit && (
              <>
                {forwardButton(lastYearInApp)}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setError("");
                    setOpeningForm({ account: "", amount: "", head: "", note: "" });
                  }}
                >
                  <Icon name="plus" /> Add one item
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${lastYearInApp ? "btn-secondary" : "btn-primary"}`}
                  onClick={openSheet}
                >
                  <Icon name="edit" /> {sheetEntered ? "Change the figures" : `Enter the figures of ${lastYear}`}
                </button>
              </>
            )
          }
          flush
        >
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Notes</th>
                  <th className="num">Liabilities</th>
                  <th className="num">Assets</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sheetRows("liabilities")}
                {members.advances > 0 &&
                  row("advances", "Advances from members", "from the members' dues below", "liabilities", members.advances, { edit: editDues })}
                {totals.surplus >= 0 && surplusRow()}
                {gap > 0 && gapRow()}
                {sheetRows("assets")}
                {(members.dues > 0 || !ownDues.length) &&
                  row(
                    "dues",
                    ownDues.length ? "Members' dues, from the members' list" : "Members' dues",
                    members.kinds || "from the members' dues below",
                    "assets",
                    members.dues,
                    { edit: editDues },
                  )}
                {totals.surplus < 0 && surplusRow()}
                {gap < 0 && gapRow()}
                <tr className="bg-slate-50 font-semibold">
                  <td>Total</td>
                  <td />
                  <td className="num">{bothSides}</td>
                  <td className="num">{bothSides}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
          {ownSurplus ? (
            <div className="p-4 sm:px-5">
              <Alert
                tone="info"
                title="The Income & Expenditure A/c can now be typed"
                action={
                  canEdit && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={openSheet}>
                      Move it
                    </button>
                  )
                }
              >
                “{ownSurplus.label}” is an item of its own here. In the form it is moved to the Income &amp; Expenditure A/c;
                check it and press Save.
              </Alert>
            </div>
          ) : gap ? (
            <div className="p-4 sm:px-5">
              <Alert tone="warning" title={`The two sides differ by ${formatMoney(Math.abs(gap))}`}>
                {gap > 0 ? "Liabilities" : "Assets"} are less. An amount is missing or wrong, or the members&apos; dues below
                aren&apos;t complete yet. The accounts show it as “Difference in opening balances” until it is put right.
              </Alert>
            </div>
          ) : (
            <p className="px-4 py-3 text-sm text-slate-600 sm:px-5">
              {surplusTyped === null
                ? "Check the total and the Income & Expenditure A/c against last year's printed balance sheet. If they aren't the same, an amount is missing or wrong."
                : "Both sides agree. Check the total against last year's printed balance sheet."}
            </p>
          )}
          {undepreciated.length > 0 && (
            <div className="px-4 pb-4 sm:px-5">
              <Alert
                tone="warning"
                title={`FY ${data.previousYear?.year}'s depreciation isn't charged yet`}
                action={
                  <Link href={`/society/${societyId}/year/${data.previousYear?.id}/assets`} className="btn btn-secondary btn-sm">
                    Open its assets
                  </Link>
                }
              >
                {undepreciated.map((a) => a.name).join(", ")}: save the depreciation there first, then press “Bring forward” here,
                so that this year starts with the right value.
              </Alert>
            </div>
          )}
          {differences.length > 0 && (
            <div className="px-4 pb-4 sm:px-5">
              <Alert
                tone="warning"
                title={
                  openingItems.length
                    ? `Not the same as FY ${data.previousYear?.year}'s closing balances`
                    : `FY ${data.previousYear?.year}'s closing balances aren't brought forward yet`
                }
                action={forwardButton(false)}
              >
                {openingItems.length ? (
                  <>
                    {differences
                      .slice(0, 4)
                      .map((d) => `${d.name}: ${formatMoney(d.opening)} here, ${formatMoney(d.lastClosing)} at the end of last year`)
                      .join("; ")}
                    {differences.length > 4 ? `; and ${differences.length - 4} more` : ""}. Bring them forward again if
                    last year&apos;s books changed after this year was started.
                  </>
                ) : (
                  <>
                    Last year closed with {differences.length} balance{differences.length === 1 ? "" : "s"} (cash, bank,
                    funds, deposits …) that this year doesn&apos;t start with yet. “Bring forward” copies them here.
                  </>
                )}
              </Alert>
            </div>
          )}
        </Section>

        {/* What became of the unpaid bills and provisions in it */}
        {unpaid.length > 0 && (
          <Section
            title={`Unpaid bills and provisions of ${lastYear}`}
            description={`What was still to be paid on ${lastDay}. Paying it isn't this year's expense; only what is paid above it is. What isn't paid stays in the balance sheet.`}
            flush
          >
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num">Unpaid on {lastDay}</th>
                    <th className="num">Paid this year</th>
                    {unpaid.some((u) => u.writtenBack) && <th className="num">Not payable</th>}
                    <th className="num">Still unpaid</th>
                    {canEdit && <th className="hidden sm:table-cell" />}
                  </tr>
                </thead>
                <tbody>
                  {unpaid.map((u) => (
                    <tr key={`${u.account}:${u.head}`}>
                      <td className="min-w-[9.5rem]">
                        {u.head}
                        {u.account === "payables" && !u.for ? (
                          <span className="block text-xs text-slate-500">
                            Not for any expense yet.
                            {canEdit && notSplit && (
                              <>
                                {" "}
                                <button type="button" className="link text-left" onClick={() => openItem(notSplit)}>
                                  Choose what it was for
                                </button>
                              </>
                            )}
                          </span>
                        ) : (
                          u.note && <span className="block text-xs text-slate-500">{u.note}</span>
                        )}
                        {/* On a phone the last column is out of sight. */}
                        {canEdit && <div className="mt-2 flex flex-col items-start gap-1 sm:hidden">{unpaidActions(u)}</div>}
                      </td>
                      <td className="num">{formatMoney(u.opening)}</td>
                      <td className="num">{u.paid ? formatMoney(u.paid) : "—"}</td>
                      {unpaid.some((x) => x.writtenBack) && <td className="num">{u.writtenBack ? formatMoney(u.writtenBack) : "—"}</td>}
                      <td className="num font-semibold">{u.left > 0.004 ? formatMoney(u.left) : "—"}</td>
                      {canEdit && (
                        <td className="hidden w-px whitespace-nowrap sm:table-cell">
                          <div className="flex justify-end gap-2">{unpaidActions(u)}</div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        )}

        {/* Last year's income and expenditure */}
        <Section
          title={`Income & expenditure of ${lastYear}`}
          description="Only the “last year” column of this year's Income & Expenditure account. Nothing else is worked out from it."
          actions={
            canEdit && (
              <button
                type="button"
                className={`btn btn-sm ${lastYearInApp && !lastYearTyped ? "btn-secondary" : "btn-primary"}`}
                onClick={() => setTyping("income")}
              >
                <Icon name="edit" />{" "}
                {lastYearTyped ? "Change the figures" : lastYearInApp ? "Type the figures instead" : `Enter the figures of ${lastYear}`}
              </button>
            )
          }
        >
          <p className="text-sm text-slate-600">
            {lastYearTyped
              ? `Typed in from the printed account of ${lastYear}: income ${typedTotal("income")}, expenditure ${typedTotal("expenditure")}.${
                  lastYearInApp
                    ? ` These are used, not the books of FY ${data.previousYear?.year} kept in the app; remove them (in “Change the figures”) to use the books.`
                    : ""
                }`
              : lastYearInApp
                ? `Taken from the books of FY ${data.previousYear?.year}, which is kept in the app: nothing to type. Only if that year isn't entered here in full, type the figures of its printed account instead.`
                : `${lastYear} isn't kept in the app, so its figures aren't known. Copy them once from its printed Income & Expenditure account, depreciation included; every head it had can be entered.`}
          </p>
        </Section>

        {/* What each member owed */}
        <Section
          title={`Members' dues of ${lastYear}`}
          description={`What each member owed, or had paid ahead, on ${lastDay}: the opening balance in the member's account on ${firstDay}.`}
          actions={
            canEdit &&
            openingDues.length > 0 && (
              <>
                {lastYearInApp && (
                  <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={bringMembersForward}>
                    <Icon name="swap" /> Bring forward from FY {data.previousYear?.year}
                  </button>
                )}
                <button
                  type="button"
                  className={`btn btn-sm ${lastYearInApp ? "btn-secondary" : "btn-primary"}`}
                  onClick={() => setTypingDues(true)}
                >
                  <Icon name="edit" /> {owing + ahead ? "Change the list" : "Enter the list"}
                </button>
              </>
            )
          }
        >
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-slate-500">Owed to the society</dt>
              <dd className="font-medium text-slate-900">
                {formatMoney(members.dues)}
                {owing > 0 && <span className="font-normal text-slate-500"> – {owing} member{owing === 1 ? "" : "s"}</span>}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Paid in advance</dt>
              <dd className="font-medium text-slate-900">
                {formatMoney(members.advances)}
                {ahead > 0 && <span className="font-normal text-slate-500"> – {ahead} member{ahead === 1 ? "" : "s"}</span>}
              </dd>
            </div>
          </dl>
          {members.kinds && <p className="mt-3 text-sm text-slate-600">Of it: {members.kinds}.</p>}
          {ownDues.length > 0 && (
            <div className="mt-4">
              <Alert
                tone="info"
                title={`In the balance sheet as one amount${ownDues.length > 1 ? " each" : ""}: ${ownDues
                  .map((d) => `“${d.name}” ${formatMoney(d.amount)}`)
                  .join(", ")}`}
                action={
                  canEdit && (
                    <span className="flex flex-wrap gap-2">
                      {(!ownDuesNow || ownDuesNow.left > 0.004) && (
                        <Link
                          href={`${base}/transactions?add=income&head=${encodeURIComponent(PREVIOUS_DUES_HEAD)}`}
                          className="btn btn-primary btn-sm"
                        >
                          Enter money received
                        </Link>
                      )}
                      {openingDues.length > 0 && (
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTypingDues(true)}>
                          Enter the list
                        </button>
                      )}
                    </span>
                  )
                }
              >
                {ownDuesNow && ownDuesNow.received > 0.004
                  ? `${formatMoney(ownDuesNow.received)} of it has come in this year; ${formatMoney(ownDuesNow.left)} is still to come. `
                  : ""}
                Money received for it is entered in “Add income” under “{PREVIOUS_DUES_HEAD}”: it is shown with this
                year&apos;s income and taken off these dues.{" "}
                {ownDuesNow && ownDuesNow.received > 0.004
                  ? ""
                  : "If you know which members owed it, enter the list instead, so that each member's own account starts with it; the one amount is then taken out."}
              </Alert>
            </div>
          )}
          {membersDiffer && (
            <div className="mt-4">
              <Alert tone="warning" title={`Not the same as FY ${data.previousYear?.year}'s closing balances`}>
                Dues less advances come to {formatMoney(members.dues - members.advances)} here and{" "}
                {formatMoney(lastMembers)} at the end of last year.
              </Alert>
            </div>
          )}
        </Section>

        {/* Share capital */}
        <Section
          title="Share capital"
          description="The balance sheet opens with the shares the bye-laws allow the society to issue, then the shares members hold."
          actions={
            canEditSociety && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setError("");
                  setCapitalForm({
                    shares: authorised ? String(authorised.shares) : "",
                    shareValue: authorised ? String(authorised.shareValue) : "",
                  });
                }}
              >
                <Icon name="edit" /> {authorised ? "Change" : "Enter authorised capital"}
              </button>
            )
          }
        >
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-slate-500">Authorised</dt>
              <dd className="font-medium text-slate-900">
                {authorised
                  ? `${authorised.shares} shares of ${formatMoneyShort(Number(authorised.shareValue))} each (${formatMoney(Number(authorised.shares) * Number(authorised.shareValue))})`
                  : "Not entered – the line is left out of the balance sheet"}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500">Issued and paid up</dt>
              <dd className="font-medium text-slate-900">
                {formatMoney(-(accounts.balances.get("shareCapital")?.closing || 0))}
                <span className="font-normal text-slate-500">
                  {" "}
                  – from the opening balance of share capital and the receipts under “Shares Fee”
                </span>
              </dd>
            </div>
          </dl>
        </Section>

        {/* Funds */}
        <Section
          id="funds"
          title="Funds"
          description="Money set aside for a purpose: sinking fund, repairs fund … Which charges and heads add to a fund is chosen in “Income & expense heads”; an adjustment can add to one too."
          actions={
            canEditSociety && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setError("");
                  setAccountForm({ kind: "fund", name: "", side: "liability" });
                }}
              >
                <Icon name="plus" /> Add fund
              </button>
            )
          }
        >
          <div className="space-y-3">
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
              <span className="font-medium text-slate-900">Reserve fund</span> is always there. Entrance fees, transfer
              fees and donations go to it and not to the year&apos;s income, as the bye-laws say; each is shown under its own
              name in the balance sheet. Its balance from last year is entered in the balance sheet above.
            </p>
            {Object.entries(chart.funds || {}).length === 0 ? (
              <p className="text-sm text-slate-500">No other funds yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {Object.entries(chart.funds || {}).map(([id, f]) => (
                  <li key={id} className="flex items-center gap-3 px-3 py-2">
                    <span className="flex-1 font-medium text-slate-900">{f.name}</span>
                    {canEditSociety && (
                      <>
                        <button
                          type="button"
                          className="btn btn-ghost btn-icon btn-sm"
                          aria-label={`Rename ${f.name}`}
                          onClick={() => setAccountForm({ kind: "fund", id, name: f.name, side: "liability" })}
                        >
                          <Icon name="edit" />
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger-ghost btn-icon btn-sm"
                          aria-label={`Remove ${f.name}`}
                          onClick={() => removeAccount("fund", id)}
                        >
                          <Icon name="trash" />
                        </button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canEditSociety && (
              <div className="flex flex-wrap gap-2">
                {STANDARD_FUNDS.filter(
                  (s) =>
                    !Object.values(chart.funds || {}).some(
                      (f) => f.name.toLowerCase() === s.name.toLowerCase() || (isBadDebts(s.name) && isBadDebts(f.name)),
                    ),
                ).map((s) => (
                  <button
                    key={s.name}
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => saveAccount(undefined, s)}
                  >
                    <Icon name="plus" /> {s.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </Section>

        {/* Other accounts */}
        <Section
          title="Other balance-sheet items"
          description="Anything else the society owns or owes, e.g. a loan, shares of the housing federation, a security deposit taken from a contractor. Assets that wear out (pump, furniture, CCTV …) are added in Assets & depreciation."
          actions={
            canEditSociety && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setError("");
                  setAccountForm({ kind: "custom", name: "", side: "asset" });
                }}
              >
                <Icon name="plus" /> Add item
              </button>
            )
          }
        >
          {Object.entries(chart.custom || {}).length === 0 ? (
            <p className="text-sm text-slate-500">
              None. The standard items (fixed assets, investments, deposits, outstanding expenses, TDS …) are always
              available.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {Object.entries(chart.custom || {}).map(([id, c]) => (
                <li key={id} className="flex items-center gap-3 px-3 py-2">
                  <span className="flex-1 font-medium text-slate-900">{c.name}</span>
                  {isFixedAsset(c) ? (
                    <Link href={`${base}/assets`} className="badge badge-blue">
                      Fixed asset{assetRates[`custom:${id}`] ? ` · ${assetRates[`custom:${id}`]}% a year` : ""}
                    </Link>
                  ) : (
                    <Badge tone="slate">{c.side === "asset" ? "Asset" : "Liability"}</Badge>
                  )}
                  {canEditSociety && (
                    <>
                      <button
                        type="button"
                        className="btn btn-ghost btn-icon btn-sm"
                        aria-label={`Rename ${c.name}`}
                        onClick={() => setAccountForm({ kind: "custom", id, name: c.name, side: c.side })}
                      >
                        <Icon name="edit" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger-ghost btn-icon btn-sm"
                        aria-label={`Remove ${c.name}`}
                        onClick={() => removeAccount("custom", id)}
                      >
                        <Icon name="trash" />
                      </button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>

      {/* Fund / account name */}
      <Modal
        isOpen={accountForm !== null}
        onClose={() => setAccountForm(null)}
        title={
          accountForm?.id
            ? "Rename"
            : accountForm?.kind === "fund"
              ? "Add fund"
              : "Add balance-sheet item"
        }
      >
        {accountForm && (
          <form onSubmit={saveAccount} className="space-y-4">
            <Field label="Name" htmlFor="acc-name" required>
              <input
                id="acc-name"
                className="input"
                value={accountForm.name}
                autoFocus
                onChange={(e) => setAccountForm({ ...accountForm, name: e.target.value })}
                placeholder={accountForm.kind === "fund" ? "e.g. Major repairs fund" : "e.g. Lift (at cost)"}
              />
            </Field>
            {accountForm.kind === "custom" && !accountForm.id && (
              <Field label="It is" htmlFor="acc-side">
                <select
                  id="acc-side"
                  className="input"
                  value={accountForm.side}
                  onChange={(e) => setAccountForm({ ...accountForm, side: e.target.value as "asset" | "liability" })}
                >
                  <option value="asset">Something the society owns or is owed (asset)</option>
                  <option value="liability">Something the society owes (liability)</option>
                </select>
              </Field>
            )}
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setAccountForm(null)}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* Authorised share capital */}
      <Modal
        isOpen={capitalForm !== null}
        onClose={() => setCapitalForm(null)}
        title="Authorised share capital"
        description="As in the society's bye-laws and at the top of the audited balance sheet, e.g. 500 shares of ₹50 each."
      >
        {capitalForm && (
          <form onSubmit={saveCapital} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Number of shares" htmlFor="cap-shares">
                <input
                  id="cap-shares"
                  className="input"
                  type="number"
                  min="0"
                  step="1"
                  inputMode="numeric"
                  autoFocus
                  value={capitalForm.shares}
                  onChange={(e) => setCapitalForm({ ...capitalForm, shares: e.target.value })}
                />
              </Field>
              <Field label="Value of one share (₹)" htmlFor="cap-value">
                <input
                  id="cap-value"
                  className="input"
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  value={capitalForm.shareValue}
                  onChange={(e) => setCapitalForm({ ...capitalForm, shareValue: e.target.value })}
                />
              </Field>
            </div>
            <p className="text-xs text-slate-500">Leave both empty to take the line out of the balance sheet.</p>
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setCapitalForm(null)}>
                Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {typing === "sheet" && (
        <LastYearSheetDialog
          societyId={societyId}
          yearId={yearId}
          label={lastYear}
          date={lastDay}
          lines={sheet}
          surplus={surplus}
          members={members}
          heads={accrualHeads}
          assets={fixedAssets(yearChart, assetRates)}
          start={new Date(range.start).getFullYear()}
          fds={data.fds}
          lastDay={range.start - 1}
          duesNames={duesNames}
          canAddReceipts={canEditSociety}
          onMembers={editDues}
          onAddBank={canEditSociety && ownerId ? () => setAddingBank(true) : undefined}
          onClose={() => setTyping(null)}
          onSaved={saved}
        />
      )}
      {addingBank && ownerId && (
        <BankAccountDialog
          account={null}
          banks={bankAccounts(chart)}
          year={data.year}
          present={{ name: data.society.bankName, number: data.society.bankAccountNumber }}
          societyId={societyId}
          yearId={yearId}
          ownerId={ownerId}
          onClose={() => setAddingBank(false)}
          onSaved={() => {
            setAddingBank(false);
            data.reload();
          }}
        />
      )}
      {typing === "income" && (
        <LastYearDialog
          societyId={societyId}
          yearId={yearId}
          label={lastYear}
          heads={heads}
          figures={data.year?.lastYearFigures}
          booksLabel={lastYearInApp ? `FY ${data.previousYear?.year}` : undefined}
          onClose={() => setTyping(null)}
          onSaved={saved}
        />
      )}
      {typingDues && (
        <OpeningDuesDialog
          societyId={societyId}
          yearId={yearId}
          label={lastYear}
          date={lastDay}
          members={openingDues}
          replaces={ownDues}
          duesNames={duesNames}
          onClose={() => setTypingDues(false)}
          onSaved={() => {
            setTypingDues(false);
            data.reload();
          }}
        />
      )}

      {/* Opening balance item */}
      <Modal
        isOpen={openingForm !== null}
        onClose={() => setOpeningForm(null)}
        title={openingForm?.id ? "Change an item" : "Add one item"}
        description={`As in the balance sheet of ${lastYear}, on ${lastDay}.`}
      >
        {openingForm && (
          <form onSubmit={saveOpening} className="space-y-4">
            <Field label="Account" htmlFor="ob-account" required>
              <select
                id="ob-account"
                className="input"
                value={openingForm.account}
                onChange={(e) => setOpeningForm({ ...openingForm, account: e.target.value })}
              >
                <option value="">Choose…</option>
                <optgroup label="Liabilities and funds">
                  {choices
                    .filter((c) => !isDebitNature(c.type))
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </optgroup>
                <optgroup label="Assets">
                  {choices
                    .filter((c) => isDebitNature(c.type) && c.id !== "contra")
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </optgroup>
              </select>
            </Field>
            <Field label="Amount (₹)" htmlFor="ob-amount" required>
              <input
                id="ob-amount"
                className="input"
                type="number"
                step="0.01"
                inputMode="decimal"
                value={openingForm.amount}
                onChange={(e) => setOpeningForm({ ...openingForm, amount: e.target.value })}
              />
            </Field>
            {(ACCRUAL_ACCOUNTS as readonly string[]).includes(openingForm.account) && (
              <Field
                label="Which head is it for?"
                htmlFor="ob-head"
                hint="Optional. When this year's payment or receipt of it is entered, it then doesn't count again in this year's income or expenditure."
              >
                <select
                  id="ob-head"
                  className="input"
                  value={openingForm.head}
                  onChange={(e) => setOpeningForm({ ...openingForm, head: e.target.value })}
                >
                  <option value="">Not for one head</option>
                  {(openingForm.account === "payables" || openingForm.account === "prepaid"
                    ? accrualHeads.expenditure.map((h) => `exp:${h}`)
                    : accrualHeads.income.map((h) => `inc:${h}`)
                  )
                    .concat(openingForm.head || [])
                    .filter((h, i, all) => all.indexOf(h) === i)
                    .map((h) => (
                    <option key={h} value={h}>
                      {h.slice(4)}
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <Field label="Notes" htmlFor="ob-note">
              <input
                id="ob-note"
                className="input"
                value={openingForm.note}
                placeholder="e.g. MSEB deposit, FD no. 1234 at SBI"
                onChange={(e) => setOpeningForm({ ...openingForm, note: e.target.value })}
              />
            </Field>
            {error && <Alert tone="danger">{error}</Alert>}
            <div className={footerClass}>
              <button type="button" className="btn btn-secondary" onClick={() => setOpeningForm(null)}>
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
