/**
 * Bad and doubtful debts: money owed to the society, mostly members' dues,
 * that will not come any more (bad) or perhaps won't (doubtful).
 *
 * The Maharashtra form of accounts (Form N) gives it a line of its own on the
 * expenditure side, "Bad debts written off or provision made for bad debts",
 * just before depreciation, and keeps what is provided in a reserve on the
 * liabilities side, among the funds: the dues themselves stay in full. It is
 * never a payment, so neither the cash book nor "Add expense" has it.
 *
 * A debt is written off only once the auditor certified that it can't be
 * recovered and the general body agreed. It is taken out of the reserve then,
 * and only what the reserve doesn't cover is an expense of that year.
 */

/** Its line in the Income & Expenditure A/c, in the words of rule 49A. */
export const BAD_DEBTS = "Provision for bad and doubtful debts";
/** The reserve it is kept in. */
export const BAD_DEBTS_FUND = "Bad and doubtful debts reserve";
/** A debt given up that no reserve covers. */
export const BAD_DEBTS_WRITTEN_OFF = "Bad debts written off";

const LIKE = /\b(bad|doubtful)\b.*\b(debts?|debtors?|dues|arrears|advances|receivables?)\b/i;
/** Auditors' short forms: R.D.D., R.B.D.D., B.D.D.R. */
const SHORT = /\b(r\.?(b\.?)?d\.?d|b\.?d\.?d\.?[rf])\b/i;
const WRITTEN_OFF = /\bwri(te|tten|ting)[\s-]*off\b/i;

/** A line, fund or item for bad or doubtful debts, however it is spelt. */
export const isBadDebts = (name: string | null | undefined): boolean => LIKE.test(name || "") || SHORT.test(name || "");
/** … set aside in case, not given up for good. */
export const isBadDebtProvision = (name: string): boolean => isBadDebts(name) && (!WRITTEN_OFF.test(name) || /\bprov/i.test(name));
