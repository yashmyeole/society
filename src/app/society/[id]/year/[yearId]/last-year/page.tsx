"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { BankAccountDialog } from "@/components/BankAccountDialog";
import { Icon } from "@/components/Icon";
import { LastYearDialog } from "@/components/LastYearDialog";
import { LastYearSheetDialog } from "@/components/LastYearSheetDialog";
import { Modal } from "@/components/Modal";
import { OpeningsQuestion } from "@/components/OpeningsQuestion";
import { type OpeningDue, OpeningDuesDialog } from "@/components/OpeningDuesDialog";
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
  canBeInterest,
  closingAsOpening,
  depositLabel,
  depositsInBooks,
  hasBooks,
  isDebitNature,
  isFixedAsset,
  fdsOfBooks,
} from "@/lib/accounts";
import { loadSocietyRecords, loadYearTransactions } from "@/lib/access";
import { accountUse, whyKept } from "@/lib/accountUse";
import { TYPED_OPENINGS, closesWithOpenings, notLinkedEntries, notLinkedText, openingAgainstClosing, openingsTyped, openingsUnsure } from "@/lib/carryForward";
import { duesInOneAmount } from "@/lib/membersContribution";
import { PREVIOUS_DUES_HEAD } from "@/lib/transactionHeads";
import { assetRegister, fixedAssets, ratesChangedSince, ratesOf } from "@/lib/assets";
import { newKey, saveChanges, saveErrorMessage } from "@/lib/audit";
import { isBadDebts } from "@/lib/badDebts";
import { bankAccounts, bankAccountsOf, bankBalances, bankLedger, bankOpeningPath, bankOpenings, openingsFromLastYear } from "@/lib/banks";
import { cashBalances } from "@/lib/cash";
import { formatDate } from "@/lib/dateFormat";
import { READY_DUES, duesKind } from "@/lib/duesKinds";
import { type StatementsInput, lastYearHeads, typedLastYear } from "@/lib/finalStatements";
import { formatMoney, formatMoneyShort, yearLabelBefore } from "@/lib/format";
import {
  type ListedDues,
  STANDARD_FUNDS,
  isSurplusName,
  lastYearSheet,
  listedDues,
  resultsApart,
  savedSurplus,
  sheetTotals,
  surplusBalance,
} from "@/lib/lastYearSheet";
import {
  formatMemberLocation,
  getFinancialYearRange,
  hasAnyDemand,
  membersCarriedForward,
  membersOnFirstDay,
  orderMembersByFlat,
} from "@/lib/memberDues";
import { chartFor, useAccounts, usePreviousBooks, usePreviousStatements } from "@/lib/useAccounts";
import { duesAsOneAmount, forwardUpdates, keptOut, lessKept, oneAmountsForward, oneAmountsForwardText, typedAgain } from "@/lib/openingDues";
import { type YearData, useYearData } from "@/lib/useYearData";

const footerClass = "flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end";
const unique = (list: string[]) => Array.from(new Set(list.filter(Boolean)));

/** "Maintenance ₹900.00, Shed ₹300.00": what the members' list says the dues are for. */
const kindsInList = (listed: ListedDues[]): string =>
  listed.some((l) => l.kind) ? listed.map((l) => `${l.name || "not said for what"} ${formatMoney(l.amount)}`).join(", ") : "";

const resultText = (n: number) => `a ${n < 0 ? "deficit" : "surplus"} of ${formatMoney(Math.abs(n))}`;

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
  const previous = usePreviousBooks(data);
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

  const removeAccount = async (kind: "fund" | "custom", id: string) => {
    const account = `${kind}:${id}`;
    const name = accountInfo(account, chart).name;
    if (!ownerId || busy) return;
    // The list is the society's: every year is looked at, not only this one.
    setBusy(true);
    let kept: string;
    try {
      const years = await loadSocietyRecords<YearData>("financialYears", societyId, ownerId);
      const entries = await loadYearTransactions<(typeof data.transactions)[number]>(years.map((y) => y.id), ownerId);
      kept = whyKept(account, accountUse(account, { chart, years, entries, fds: data.fds }), chart);
    } catch (err) {
      alert(saveErrorMessage(err));
      return;
    } finally {
      setBusy(false);
    }
    if (kept) {
      alert(kept);
      return;
    }
    if (!window.confirm(`Remove ${name}? No year has any figures under it.`)) return;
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
  /** What members owe, added as one amount: the members' list takes its place. */
  const oneAmounts = duesAsOneAmount(data.year?.openingBalances, chart);
  const ownDues = oneAmounts.dues.filter((d) => d.amount);
  /** Last year's own books closed with it too: it isn't in the members' accounts there, so it stays beside them. */
  const lastClosing = (account: string) => previous?.balances.get(account)?.closing || 0;
  /** Last year's own books have them as one amount too: the members' list doesn't take their place. */
  const duesStay = ownDues.some((d) => Math.abs(lastClosing(d.account)) > 0.004);
  const [openingForm, setOpeningForm] = useState<{
    id?: string;
    account: string;
    amount: string;
    head: string;
    note: string;
    /** A second line of the same account is what is wanted. */
    second?: boolean;
  } | null>(null);
  /** The one item that is there already for the account chosen in “Add one item”. */
  const alreadyThere = (() => {
    if (!openingForm || openingForm.id || openingForm.second || !openingForm.account) return undefined;
    const accrual = (ACCRUAL_ACCOUNTS as readonly string[]).includes(openingForm.account);
    const same = openingItems.filter((l) => l.account === openingForm.account && (!accrual || l.head === openingForm.head));
    return same.length === 1 ? same[0] : undefined;
  })();

  const saveOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!openingForm) return;
    if (alreadyThere) {
      setError("Choose first: change the amount that is there, or add a second line.");
      return;
    }
    const amount = Number(openingForm.amount);
    if (!openingForm.account || !(Math.abs(amount) > 0)) {
      setError("Choose the account and enter the amount.");
      return;
    }
    const accrual = (ACCRUAL_ACCOUNTS as readonly string[]).includes(openingForm.account);
    const id = openingForm.id || newKey(`financialYears/${yearId}/openingBalances`);
    const before = data.year?.openingBalances?.[id] || null;
    const record: OpeningBalanceItem = typedAgain(
      {
        account: openingForm.account,
        amount: Math.round(amount * 100) / 100,
        head: accrual && openingForm.head ? openingForm.head : null,
        note: openingForm.note.trim(),
      },
      before,
    );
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
    // Entered out of last year's dues in one amount for members who aren't in that list: it stays with them.
    const kept = keptOut(data.statements, carried?.dues || {});
    const items = lessKept(closingAsOpening(previous, last.journals), duesAsOneAmount(data.year?.openingBalances, chart), kept);
    return { items, money, members, kinds, carried };
  }, [previous, previousMembers, data.previousYear, data.previousTransactions, data.year, data.members, data.statements, chart, yearId]);
  /** Depreciation not charged yet last year: its assets would come forward at too high a value. */
  const undepreciated = useMemo(() => {
    if (!previous?.yearOver || !data.previousYear) return [];
    const lastChart = chartFor(data, "previous");
    return assetRegister(previous, lastChart, ratesOf(lastChart, data.previousYear)).filter((a) => a.worked > 0 && a.depreciation < 0.005);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the chart comes from these
  }, [previous, data.previousYear, data.chart]);
  /** Last year's closing beside this year's opening. Only when its books are kept here and it is over: until then it has no closing balances. */
  const compared = useMemo(
    () => (hasBooks(previous) && previous.yearOver && accounts ? openingAgainstClosing(previous, accounts, chart) : []),
    [previous, accounts, chart],
  );
  const differences = compared.filter((d) => Math.abs(d.difference) > 0.004);
  const agree = compared.length > 0 && closesWithOpenings(compared);
  /** Typed from the audited balance sheet: it outranks the books of an older year added later. */
  const typedHere = !!data.year && !!data.previousYear && openingsTyped(data.year);
  /** Typed or brought forward: only the treasurer knows. */
  const unsure = !!data.year && !!data.previousYear && openingsUnsure(data.year, data.previousYear);
  /** Receipts of last year that are in no member's ledger. */
  const notLinked = useMemo(
    () => (previous && previousMembers ? notLinkedEntries(previous, previousMembers.statements, data.previousTransactions) : []),
    [previous, previousMembers, data.previousTransactions],
  );
  const notLinkedTotal = Math.abs(previous?.members.unlinked || 0);

  const bringForward = async () => {
    if (!data.previousYear || !forward) return;
    const { items, money, members: owing, kinds, carried } = forward;
    const label = `FY ${data.previousYear.year}`;
    // Once this year's depreciation is charged, its rates are its own.
    const newRates = data.year?.journals?.depreciation ? [] : ratesChangedSince(yearChart, data.year, data.previousYear);
    // With them the Income & Expenditure A/c, if it was typed: last year's books give it.
    const entered = Object.keys(data.year?.openingBalances || {}).length;
    const replaced = differences.map((d) => `${d.name}: ${formatMoney(d.opening)} → ${formatMoney(d.closing)}`);
    const questions = [
      ...(typedHere && !agree
        ? [
            `The figures here were typed from the printed balance sheet. If it is the audited one and ${label} isn't entered in full yet, press Cancel and leave them.`,
          ]
        : []),
      ...(previous && !previous.yearOver
        ? [`${label} isn't over yet: its balances as on today are copied. Bring them forward again after its last day.`]
        : []),
      ...(entered
        ? [
            `Replace the ${entered} balance${entered === 1 ? "" : "s"} entered here with ${label}'s ${previous?.yearOver ? "closing " : ""}balances?${
              replaced.length ? `\n${replaced.slice(0, 12).join("\n")}${replaced.length > 12 ? `\nand ${replaced.length - 12} more` : ""}` : ""
            }`,
          ]
        : []),
      ...(money.some((m) => m.now) && !(entered && replaced.length)
        ? [`These change too:\n${money.map((m) => `${m.name}: ${formatMoney(m.now)} → ${formatMoney(m.last)}`).join("\n")}`]
        : []),
      ...(owing.length && carried
        ? [
            `What ${owing.length} member${owing.length === 1 ? "" : "s"} owed or had paid ahead changes too. All members then: owed ${formatMoney(carried.arrears)}, in advance ${formatMoney(carried.advance)}.`,
          ]
        : []),
      ...(notLinked.length
        ? [`Not linked to a member in ${label}: ${notLinkedText(notLinked)}. It goes over on a line of its own, “${accountInfo("notLinked").name}”.`]
        : []),
      ...(newRates.length
        ? [`The depreciation rates become last year's too:\n${newRates.map((r) => `${r.name}: ${r.now}% → ${r.last}%`).join("\n")}`]
        : []),
    ];
    // Typed ones stand before the books' own in the last-year column, which then wouldn't fit this balance sheet.
    const typedIncome = typedLastYear(data.year?.lastYearFigures);
    const typedGoes = hasBooks(previous) && typedIncome.income.length + typedIncome.expenditure.length > 0;
    if (typedGoes) questions.push(`Last year's income and expenditure were typed here too. They are taken out: the books of ${label} give them from now on, as they fit this balance sheet.`);
    if (questions.length && !window.confirm(questions.join("\n\n"))) return;
    const updates: Record<string, unknown> = Object.fromEntries(money.map((m) => [m.path, m.last]));
    newRates.forEach((r) => {
      updates[`financialYears/${yearId}/depreciationRates/${r.account}`] = r.last;
    });
    // All of them, also when last year has none: half typed and half brought forward, the two sides can't agree.
    if (items.length || entered) {
      const path = `financialYears/${yearId}/openingBalances`;
      updates[path] = items.length ? Object.fromEntries(items.map((item) => [newKey(path), item])) : null;
    }
    [...owing, ...kinds].forEach(([memberId, d]) => {
      updates[`financialYears/${yearId}/memberDues/${memberId}/openingDue`] = d.openingDue;
      updates[`financialYears/${yearId}/memberDues/${memberId}/openingInterest`] = d.openingInterest;
      updates[`financialYears/${yearId}/memberDues/${memberId}/openingParts`] = d.openingParts || null;
    });
    if (typedGoes) updates[`financialYears/${yearId}/lastYearFigures`] = null;
    if (!Object.keys(updates).length) return;
    updates[`financialYears/${yearId}/openingFrom`] = data.previousYear.id;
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
        before: { openingBalances: data.year?.openingBalances || null, ...(typedGoes ? { lastYearFigures: data.year?.lastYearFigures } : {}), ...names("now") },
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
      alert(`No charges are set for ${label}. Add them there first (Bills → Charges & interest), otherwise every payment would look like an advance.`);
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
    // Last year's dues are in the balance sheet as one amount: the members' own take its place, unless
    // last year's books closed with such an amount as well.
    const ones = oneAmountsForward(oneAmounts, lastClosing, { arrears, advance }, keptOut(data.statements, dues));
    const onesText = oneAmountsForwardText(ones, formatMoney);
    const changedItems = [...ones.replaced, ...ones.back].flatMap((d) => d.itemIds);
    const ok = window.confirm(
      `Start this year with what each member's account closed with in ${label}?\n\n` +
        `${count} members\nOwed: ${formatMoney(arrears)}${interest > 0 ? ` (of which interest ${formatMoney(interest)})` : ""}\n` +
        `Paid in advance: ${formatMoney(advance)}\n\nThis replaces what is entered for these members now.${
          onesText ? ` ${onesText}` : ""
        }`,
    );
    if (!ok) return;
    const updates = forwardUpdates(yearId, dues, ones, data.year?.openingBalances);
    setBusy(true);
    setError("");
    try {
      await saveChanges(updates, {
        societyId,
        yearId,
        action: "update",
        entity: "opening",
        summary: `Opening balances of ${count} members brought forward from ${label}: arrears ${formatMoney(arrears)}, advance ${formatMoney(advance)}${
          onesText ? `. ${onesText}` : ""
        }`,
        before: changedItems.length ? Object.fromEntries(changedItems.map((id) => [id, data.year?.openingBalances?.[id]])) : null,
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

  const listed = listedDues(openingDues);
  const members = {
    dues: openingDues.reduce((s, m) => s + Math.max(m.opening, 0), 0),
    advances: openingDues.reduce((s, m) => s - Math.min(m.opening, 0), 0),
    kinds: kindsInList(listed),
    listed,
  };
  const owing = openingDues.filter((m) => m.opening > 0).length;
  const ahead = openingDues.filter((m) => m.opening < 0).length;
  const surplus = savedSurplus(data.year?.openingBalances);
  const surplusTyped = surplusBalance(surplus);
  const totals = sheetTotals(sheet, members, surplusTyped);
  /** Added as an item of its own when this account couldn't be typed: the form moves it. */
  const ownSurplus = surplusTyped === null ? sheet.find((l) => l.surplus && l.amount) : undefined;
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
  const lastResult = typed.income.reduce((s, l) => s + l.amount, 0) - typed.expenditure.reduce((s, l) => s + l.amount, 0);
  const sheetEntered = surplusTyped !== null || openingItems.length > 0 || sheet.some((l) => l.amount);
  const membersDiffer = differences.find((d) => d.account === "members");
  /** Typed figures that the older year doesn't close with (yet): they stay. */
  const typedStays = typedHere && compared.length > 0 && !agree;
  /** Its income and expenditure are in the “last year” column (usePreviousAccounts). */
  const booksUsed = lastYearInApp && !typedStays;
  /** The result of last year's income and expenditure against “Current year” of its balance sheet, both typed. */
  const apart = resultsApart(typed, surplus);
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
      <button type="button" className={`btn btn-sm whitespace-normal text-left ${primary ? "btn-primary" : "btn-secondary"}`} disabled={busy} onClick={bringForward}>
        <Icon name="swap" /> Bring forward the balance sheet and dues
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
    fdsOfBooks(yearChart, data.fds),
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
              ? [
                  ...deposits.items.map((i) => depositLabel(i.fd)),
                  !deposits.rest
                    ? ""
                    : canBeInterest(deposits.items.map((i) => i.fd), range.start - 1, deposits.rest)
                      ? `${formatMoney(deposits.rest)} of interest added`
                      : `${formatMoney(deposits.rest)} not listed by receipt`,
                ]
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
          booksUsed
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
                {!typedStays && forwardButton(lastYearInApp && !agree)}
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
                  className={`btn btn-sm ${lastYearInApp && !typedStays ? "btn-secondary" : "btn-primary"}`}
                  onClick={openSheet}
                >
                  <Icon name="edit" /> {sheetEntered ? "Change the balance sheet" : `Enter the balance sheet of ${lastYear}`}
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
                {undepreciated.map((a) => a.name).join(", ")}:{" "}
                {typedHere
                  ? "save the depreciation there, so that the year closes with the right value."
                  : "save the depreciation there first, then bring forward here, so that this year starts with the right value."}
              </Alert>
            </div>
          )}
          {typedStays ? (
            <div className="px-4 pb-4 sm:px-5">
              <Alert tone="info" title={`FY ${data.previousYear?.year} closes with other figures`}>
                The figures here were typed from the printed balance sheet, so they stay. If that is the audited one, finish entering
                FY {data.previousYear?.year}: when it is complete, it should close with these figures. What is still different is
                listed below. Bring forward only if FY {data.previousYear?.year} is complete and right, and the figures here are not.
                <div className="mt-2">{forwardButton(false)}</div>
              </Alert>
            </div>
          ) : unsure && canEdit && data.year && data.previousYear && compared.length > 0 && !agree ? (
            <div className="px-4 pb-4 sm:px-5">
              <OpeningsQuestion societyId={societyId} year={data.year} previousYear={data.previousYear} onSaved={data.reload}>
                What is different is listed below.
              </OpeningsQuestion>
            </div>
          ) : (
            !agree &&
            differences.length > 0 && (
              <div className="px-4 pb-4 sm:px-5">
                <Alert
                  tone="warning"
                  title={
                    openingItems.length
                      ? `FY ${data.previousYear?.year} closes with other figures`
                      : `FY ${data.previousYear?.year}'s closing balances aren't brought forward yet`
                  }
                >
                  {openingItems.length ? (
                    <>
                      If the figures here are from the audited accounts, leave them and finish FY {data.previousYear?.year}. If you
                      corrected FY {data.previousYear?.year} after this year was started, bring forward again. What is different is
                      listed below.
                    </>
                  ) : (
                    <>
                      Last year closed with {differences.length} balance{differences.length === 1 ? "" : "s"} (cash, bank,
                      funds, deposits …) that this year doesn&apos;t start with yet. “Bring forward” copies them here.
                    </>
                  )}
                  <div className="mt-2">{forwardButton(false)}</div>
                </Alert>
              </div>
            )
          )}
          {notLinked.length > 0 && (
            <div className="px-4 pb-4 sm:px-5">
              <Alert
                tone={agree ? "info" : "warning"}
                title={`${formatMoney(notLinkedTotal)} of FY ${data.previousYear?.year} isn't linked to a member`}
              >
                In no member&apos;s account: {notLinkedText(notLinked)}.{" "}
                {data.previousYear?.lock ? (
                  <>
                    That year is locked, so it goes over as it is, on a line of its own: “{accountInfo("notLinked").name}”.
                  </>
                ) : (
                  <>
                    Open {notLinked.length === 1 ? "that entry" : "those entries"} there, choose the member and save; then bring
                    forward here. If you don&apos;t know whose money it is, bring forward all the same: it goes over on a line of
                    its own, “{accountInfo("notLinked").name}”.
                  </>
                )}
                <div className="mt-2">
                  <Link href={`/society/${societyId}/year/${data.previousYear?.id}/transactions`} className="btn btn-secondary btn-sm">
                    Open its entries
                  </Link>
                </div>
              </Alert>
            </div>
          )}
        </Section>

        {/* The auditor's first check of a year: it starts with what the one before it closed with */}
        {compared.length > 0 && (sheetEntered || members.dues + members.advances > 0) && (
          <Section
            title="Last year's closing and this year's opening"
            description={`What FY ${data.previousYear?.year} closed with in its own books, beside what this year starts with. The two should be the same.`}
            flush
          >
            {agree && (
              <div className="p-4 sm:px-5">
                <Alert tone="success" title="All agree">
                  This year starts with what FY {data.previousYear?.year} closed with.
                </Alert>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="num">Closing, {lastDay}</th>
                    <th className="num">Opening, {firstDay}</th>
                    <th className="num">Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {compared.map((d) => (
                    <tr key={d.account}>
                      <td className="min-w-[9.5rem]">{d.name}</td>
                      <td className="num">{formatMoney(d.closing)}</td>
                      <td className="num">{formatMoney(d.opening)}</td>
                      <td className={`num ${Math.abs(d.difference) > 0.004 ? "font-semibold text-red-700" : ""}`}>
                        {Math.abs(d.difference) > 0.004 ? formatMoney(d.difference) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Section>
        )}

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
                className={`btn btn-sm ${booksUsed && !lastYearTyped ? "btn-secondary" : "btn-primary"}`}
                onClick={() => setTyping("income")}
              >
                <Icon name="edit" />{" "}
                {lastYearTyped
                  ? "Change the income & expenditure"
                  : booksUsed
                    ? "Type the income & expenditure instead"
                    : `Enter the income & expenditure of ${lastYear}`}
              </button>
            )
          }
        >
          <p className="text-sm text-slate-600">
            {lastYearTyped
              ? `Typed in from the printed account of ${lastYear}: income ${typedTotal("income")}, expenditure ${typedTotal("expenditure")}.${
                  booksUsed
                    ? ` These are used, not the books of FY ${data.previousYear?.year} kept in the app; remove them (in “Change the income & expenditure”) to use the books.`
                    : ""
                }`
              : typedStays && lastYearInApp
                ? `FY ${data.previousYear?.year} is in the app, but it doesn't close with this year's opening balances yet, so its figures aren't used. The column stays empty until it does, or until you copy the figures here from the printed Income & Expenditure account.`
                : lastYearInApp
                ? `Taken from the books of FY ${data.previousYear?.year}, which is kept in the app: nothing to type. Only if that year isn't entered here in full, type the figures of its printed account instead.`
                : `${lastYear} isn't kept in the app, so its figures aren't known. Copy them once from its printed Income & Expenditure account, depreciation included; every head it had can be entered.`}
          </p>
          {apart !== null && (
            <div className="mt-4">
              {apart ? (
                <Alert tone="warning" title={`${formatMoney(apart)} apart: one figure is typed wrongly`}>
                  Here {lastYear} ends with {resultText(lastResult)}. In its balance sheet above, “Current year” is{" "}
                  {resultText(surplus.year || 0)}. The two should be the same; compare both with the printed accounts.
                </Alert>
              ) : (
                <Alert tone="success">
                  The result, {resultText(lastResult)}, is the same as “Current year” in the balance sheet above.
                </Alert>
              )}
            </div>
          )}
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
                  <button
                    type="button"
                    className={`btn btn-sm ${typedStays || agree ? "btn-secondary" : "btn-primary"}`}
                    disabled={busy}
                    onClick={bringMembersForward}
                  >
                    <Icon name="swap" /> Bring forward members&apos; dues only
                  </button>
                )}
                <button
                  type="button"
                  className={`btn btn-sm ${lastYearInApp && !typedStays ? "btn-secondary" : "btn-primary"}`}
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
                      {openingDues.length > 0 &&
                        (duesStay ? (
                          <Link href={`${base}/ledger`} className="btn btn-secondary btn-sm">
                            Each member&apos;s account
                          </Link>
                        ) : (
                          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTypingDues(true)}>
                            Enter the list
                          </button>
                        ))}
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
                  : duesStay
                    ? "If you know which members owed it, enter it in each member's account: there it comes out of this one amount."
                    : "If you know which members owed it, enter the list instead, so that each member's own account starts with it; the one amount is then taken out."}
              </Alert>
            </div>
          )}
          {membersDiffer && (
            <div className="mt-4">
              <Alert tone={typedStays ? "info" : "warning"} title={`FY ${data.previousYear?.year} closes with other dues`}>
                Dues less advances come to {formatMoney(membersDiffer.opening)} here and {formatMoney(membersDiffer.closing)} at the
                end of last year.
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
          onlyTyped={!data.previousYear || data.year?.openingFrom === TYPED_OPENINGS}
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
          booksLabel={booksUsed ? `FY ${data.previousYear?.year}` : undefined}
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
          oneAmounts={oneAmounts}
          stays={[...oneAmounts.dues, ...oneAmounts.advances].filter((d) => Math.abs(lastClosing(d.account)) > 0.004)}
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
                onChange={(e) => {
                  setError("");
                  setOpeningForm({ ...openingForm, account: e.target.value, head: "", second: false });
                }}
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
            {alreadyThere && (
              <Alert tone="warning" title={`${alreadyThere.label} is already there: ${formatMoney(alreadyThere.amount)}`}>
                <p>Change that amount, or add a second line?</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => openItem(alreadyThere.itemId as string)}>
                    Change that amount
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => {
                      setError("");
                      setOpeningForm({ ...openingForm, second: true });
                    }}
                  >
                    Add a second line
                  </button>
                </div>
              </Alert>
            )}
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
                label="What is it for?"
                htmlFor="ob-head"
                hint="Which income or expense was it? Needed, so that it isn't counted again this year."
              >
                <select
                  id="ob-head"
                  className="input"
                  value={openingForm.head}
                  onChange={(e) => setOpeningForm({ ...openingForm, head: e.target.value })}
                >
                  <option value="">Choose…</option>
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
