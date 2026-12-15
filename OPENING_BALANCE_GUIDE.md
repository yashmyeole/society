# Maintenance Dues: Demand vs Actual, Opening Balances and Flat Transfers

Logic: `src/lib/memberDues.ts` · Excel: `src/lib/ledgerExcel.ts` · UI: Ledger page and Members page.

## How a member's balance is worked out

```
Closing balance = Opening balance + Maintenance demand − Maintenance paid
```

| Balance  | Meaning                                              | Shown as          |
| -------- | ---------------------------------------------------- | ----------------- |
| positive | member owes the society (arrears)                    | `₹500.00 Due`     |
| negative | member paid more than the demand (credit / advance)  | `₹140.00 Advance` |
| zero     | settled                                              | `Nil`             |

Example: monthly maintenance ₹1,000 → demand ₹12,000 for the year. The member paid ₹12,140 → closing **₹140.00 Advance**, which is brought forward as next year's opening advance.

## Demand

Set on the Ledger page under **Maintenance Demand**: the amount per flat per month and how often the bill is raised (monthly / quarterly / half-yearly / yearly). The financial year runs 1 April – 31 March, taken from the year's label (`2025-2026`, `2025-26`).

A flat with a different rate gets its own monthly charge in the member's **Opening balance & rate** box.

## Actual (paid)

Income entries of the member (matched by member, not by name) with these heads:

- `Member Contribution A/C`, `Advance A/C` (and older entries with no head)
- A **Debit**-type income entry is treated as a reversal (e.g. a bounced cheque).
- An `Advance Return` expense whose notes contain the member's name is a refund of their advance.

Other receipts from the member (Transfer Fee, Donation, …) are listed separately and do not change the dues.

## Opening balance and carry forward

Each member's opening balance is entered as an amount plus **Arrears** or **Advance**. **Carry Forward from FY …** on the Ledger page copies every member's closing balance from the previous financial year (its demand must be set first).

## Flat sold during the year

Use **Transfer Flat** on the seller's card (Members page). Never rename the seller: renaming would move their past payments to the buyer.

- The seller stays as a **former member** with all their receipts. The buyer is added for the same flat.
- A month belongs to whoever is the member on the 1st of that month. Transfer on 15 Sep 2025: seller pays up to **Sep 2025**, buyer from **Oct 2025**. A transfer dated 1 Oct also gives October to the buyer. A quarterly bill is split by month.
- Seller's balance on the transfer date:
  - **Settle with the seller** (usual): the seller's dues are collected from them, or their advance is refunded to them.
  - **Carry to the new owner**: the buyer takes over the seller's arrears or advance (only if the sale agreement says so).
- The Ledger's **Member-wise Demand vs Collection** table and the Excel export list both owners, each with their own months.
- A wrong transfer can be removed with **Undo Transfer** on the buyer as long as no receipts were recorded for the buyer. The transfer date can be changed with **Edit** (both sides stay in sync).

## Where it is stored (Firebase Realtime Database)

```
financialYears/{yearId}/maintenance            { monthlyCharge, billingCycle }
financialYears/{yearId}/memberDues/{memberId}  { openingDue, monthlyCharge }   openingDue: + arrears, − advance
financialYears/{yearId}/personOpeningBalances/{name}   opening balance of non-member ledgers
members/{memberId}   joinDate, exitDate, previousMemberId, nextMemberId, transferBalance
```

Older opening balances saved at `personOpeningBalances/{societyId}/{yearId}/{name}` (where positive meant "owed to the member") are still read for members that have no new opening balance yet. They are shown with the new sign and can be confirmed by saving.
