/** Income and expense heads offered when recording transactions. */

/** Money received for what last year's balance sheet shows as members' dues (previousDues.ts). */
export const PREVIOUS_DUES_HEAD = "Previous Year Member Dues";
/** Interest the bank paid into the bank account, or in cash. */
export const FD_INTEREST_HEAD = "F.D. Interest Received";
/** Interest left in the deposit when it was renewed: income, but no money comes in (fdRenewal.ts). */
export const FD_RENEWAL_HEAD = "F.D. Interest on Renewal";

/** What interest on deposits was entered under before there were two heads for it; old entries still have it. */
export const FD_INTEREST_OLD_HEAD = "F.D.R. Interest";
/** Every head interest on fixed deposits can stand under. */
export const FD_INTEREST_HEADS = [FD_INTEREST_HEAD, FD_RENEWAL_HEAD, FD_INTEREST_OLD_HEAD];

/** Pay of the society's own staff. */
export const isPay = (head: string) => /\b(salar(y|ies)|wages?|pagar)\b/i.test(head);
/** Work that the society's own staff does, or a contractor's: the name alone doesn't say which. */
export const isStaffWork = (head: string) =>
  !isPay(head) &&
  /\b(watch\s?m[ae]n|security|guards?|sweep(er|ing)s?|safai|house\s?-?keep\w*|cleaners?|cleaning|gardener|mali|lift\s?m[ae]n|care\s?taker)\b/i.test(head) &&
  !/\btanks?\b|\bdeposits?\b/i.test(head);

export const incomeTypeOptions = [
  { value: "Member Contribution A/C", label: "Member Contribution A/C" },
  { value: PREVIOUS_DUES_HEAD, label: PREVIOUS_DUES_HEAD },
  { value: "Bank Interest", label: "Bank Interest" },
  { value: "Transfer Fee", label: "Transfer Fee" },
  { value: "Entrance Fee", label: "Entrance Fee" },
  { value: "Shares Fee", label: "Shares Fee" },
  { value: "Donation", label: "Donation" },
  { value: "Dividend", label: "Dividend" },
  { value: "Tower Rent", label: "Tower Rent" },
  { value: "Other Income", label: "Other Income" },
  { value: FD_INTEREST_HEAD, label: FD_INTEREST_HEAD },
  { value: FD_RENEWAL_HEAD, label: FD_RENEWAL_HEAD },
  { value: FD_INTEREST_OLD_HEAD, label: FD_INTEREST_OLD_HEAD },
  { value: "F.D. Closed", label: "F.D. Closed" },
  { value: "Scrap Sale", label: "Scrap Sale" },
  { value: "Advance A/C", label: "Advance A/C" },
  {
    value: "Conveyance Deed Contribution",
    label: "Conveyance Deed Contribution",
  },
  { value: "Contra", label: "Contra – money moved between cash and bank" },
];

/** Heads a member can be billed and pay under: not the ones that say where the money came from. */
export const demandHeadOptions = incomeTypeOptions.filter(
  (o) => !["Contra", PREVIOUS_DUES_HEAD, FD_INTEREST_HEAD, FD_RENEWAL_HEAD].includes(o.value),
);

export const expenseTypeOptions = [
  { value: "Repair & Maintenance", label: "Repair & Maintenance" },
  { value: "Building Repair Expenses", label: "Building Repair Expenses" },
  { value: "Lift Maintenance", label: "Lift Maintenance" },
  { value: "CCTV & Camera", label: "CCTV & Camera" },
  { value: "Salary", label: "Salary" },
  { value: "Sweeper Salary", label: "Sweeper Salary" },
  { value: "Security Guard Salary", label: "Security Guard Salary" },
  { value: "Pump Operator Salary", label: "Pump Operator Salary" },
  { value: "Electric Bill", label: "Electric Bill" },
  { value: "Water Bill", label: "Water Bill" },
  { value: "Printing & Stationary", label: "Printing & Stationary" },
  { value: "Miscellaneous Expenses", label: "Miscellaneous Expenses" },
  { value: "Conveyance", label: "Conveyance" },
  { value: "Subscription", label: "Subscription" },
  { value: "Bank Charges", label: "Bank Charges" },
  { value: "Insurance", label: "Insurance" },
  { value: "Education Fund", label: "Education Fund" },
  { value: "A.G.M. Expenses", label: "A.G.M. Expenses" },
  { value: "Audit Fee & A/C Fee", label: "Audit Fee & A/C Fee" },
  { value: "Electric Deposit", label: "Electric Deposit" },
  { value: "Donation", label: "Donation" },
  { value: "N.A.Tax", label: "N.A.Tax" },
  { value: "Fixed Deposit", label: "Fixed Deposit" },
  { value: "Advance Return", label: "Advance Return" },
  { value: "Redevelopment Expenses", label: "Redevelopment Expenses" },
  { value: "Property Tax", label: "Property Tax" },
  { value: "Other Expenses", label: "Other Expenses" },
  { value: "Conveyance Deed Expenses", label: "Conveyance Deed Expenses" },
  { value: "TDS Paid", label: "TDS Paid (to the government)" },
  { value: "Contra", label: "Contra – money moved between cash and bank" },
];
