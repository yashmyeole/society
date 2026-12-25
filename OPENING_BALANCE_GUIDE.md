# Member Dues: Demands vs Actual, Opening Balances and Flat Transfers

Logic: `src/lib/memberDues.ts` · Excel: `src/lib/ledgerExcel.ts` · UI: Demands, Ledger (member-wise and flat-wise) and Members pages.

## How a member's balance is worked out

```
Closing balance = Opening balance + Demand (all demands) − Paid
```

| Balance  | Meaning                                              | Shown as          |
| -------- | ---------------------------------------------------- | ----------------- |
| positive | member owes the society (arrears)                    | `₹500.00 Due`     |
| negative | member paid more than the demand (credit / advance)  | `₹140.00 Advance` |
| zero     | settled                                              | `Nil`             |

Example: maintenance ₹1,000 a month → demand ₹12,000 for the year. The member paid ₹12,140 → closing **₹140.00 Advance**, which is brought forward as next year's opening advance.

## Demands

Set on the **Demands** page of the financial year (button on the society page, and on the Members and Ledger pages). A year can have any number of demands, one per purpose: Maintenance, Sinking Fund, Parking, Water, a one-time Painting contribution, …

Each demand has:

- **Purpose** – shown in the ledger as e.g. `Sinking Fund – Apr 2025`.
- **Frequency** – monthly, quarterly, half-yearly, yearly (amount per bill), or **one-time** with a date.
- **Who is charged**
  - *Same amount for every flat* – optionally a different amount for some flats (`0` = exempt).
  - *Different amount per flat / selected flats* – only flats with an amount are charged: one member, a few, or every flat with its own amount (**Fill all** puts one amount in every box to start from).
- **Paid via** – the income head whose receipts pay it (default `Member Contribution A/C`).

All demands add up in one account per member; every receipt reduces that account (payments are not split per demand). The ledger shows the demand of each purpose, and the Excel **Dues Summary** has a column per demand.

The financial year runs 1 April – 31 March, taken from the year's label (`2025-2026`, `2025-26`). **Copy recurring demands from FY …** copies the previous year's demands (not one-time ones) into an empty year.

The old single "Maintenance Demand" setting (₹ per month + billing cycle, and per-member monthly rates) is shown as a **Maintenance** demand and is saved in the new form the first time a demand is added, edited or deleted.

## Actual (paid)

Income entries of the member (matched by member, not by name) with these heads:

- `Member Contribution A/C`, `Advance A/C` (and older entries with no head)
- the **Paid via** head of any demand of the year
- A **Debit**-type income entry is treated as a reversal (e.g. a bounced cheque).
- An `Advance Return` expense whose notes contain the member's name is a refund of their advance.

Other receipts from the member (Transfer Fee, Donation, …) are listed separately and do not change the dues.

## Opening balance and carry forward

Each member's opening balance is entered as an amount plus **Arrears** or **Advance**. **Carry Forward from FY …** on the Ledger page copies every member's closing balance from the previous financial year (its demands must be set first).

## Flat sold during the year

Use **Transfer Flat** on the seller's card (Members page). Never rename the seller: renaming would move their past payments to the buyer.

- The seller stays as a **former member** with all their receipts. The buyer is added for the same flat.
- A month belongs to whoever is the member on the 1st of that month. Transfer on 15 Sep 2025: seller pays up to **Sep 2025**, buyer from **Oct 2025**. A transfer dated 1 Oct also gives October to the buyer. A quarterly or yearly bill is split by month. A one-time demand goes to whoever owns the flat on its date.
- Demands belong to the flat: a buyer with no amount of their own pays the seller's amount for each demand. Give the buyer their own amount on the Demands page if it differs.
- Seller's balance on the transfer date:
  - **Settle with the seller** (usual): the seller's dues are collected from them, or their advance is refunded to them.
  - **Carry to the new owner**: the buyer takes over the seller's arrears or advance (only if the sale agreement says so).
- The Ledger's **Member-wise Demand vs Collection** table and the Excel export list both owners, each with their own months.
- A wrong transfer can be removed with **Undo Transfer** on the buyer as long as no receipts were recorded for the buyer. The transfer date can be changed with **Edit** (both sides stay in sync).

## Member-wise or flat-wise ledger

The Ledger page has a **Member-wise / Flat-wise** switch (the choice is remembered in the browser).

- **Member-wise** – one ledger per member. This is the official record: membership ends on the date of sale, and dues, no-dues and refunds are settled with the member.
- **Flat-wise** – one ledger per flat (wing + flat number). Everyone who owned the flat during the year is in it, with a *Member* column and one running balance:
  - Opening = the owners' openings added together; closing = the owners' closing balances added together.
  - The change of owner is one row, e.g. *Flat transferred from Meena S.Kulkarni to Suresh Joshi – ₹900.00 Due to be settled by Meena S.Kulkarni*. With **Carry to the new owner** the balance simply continues, so no amount is shown on that row.
  - An **Owners** table shows each owner's own account; click an owner to open their member ledger. A member ledger links back to the whole flat.
  - **Flat-wise Demand vs Collection** lists one line per flat, with each owner's balance under the flat's closing.
  - A ⚠ marks a flat where two members are charged for the same months (a duplicate member, or a sale entered without **Transfer Flat**).
  - **Download All Flats Ledger** gives a *Flat Summary* sheet plus one sheet per flat.

## Where it is stored (Firebase Realtime Database)

```
financialYears/{yearId}/demands/{demandId}     { name, frequency, mode: same|per-member, amount,
                                                 memberAmounts: { memberId: amount }, dueDate, incomeHead, order }
financialYears/{yearId}/memberDues/{memberId}  { openingDue }   + arrears, − advance
financialYears/{yearId}/maintenance            old single setting { monthlyCharge, billingCycle } (read until demands are saved)
financialYears/{yearId}/personOpeningBalances/{name}   opening balance of non-member ledgers
members/{memberId}   joinDate, exitDate, previousMemberId, nextMemberId, transferBalance
```

Older opening balances saved at `personOpeningBalances/{societyId}/{yearId}/{name}` (where positive meant "owed to the member") are still read for members that have no new opening balance yet. They are shown with the new sign and can be confirmed by saving.
