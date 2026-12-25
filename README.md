# Housing Society Manager

Accounts, bills, dues and audit papers for small co-operative housing societies in Maharashtra, made for treasurers who aren't accountants. Built with Next.js and Firebase.

## Features

- **Money in and out**: receipts and payments with receipt and voucher numbers, bill and cheque details, several months or members at once, money moved between cash and bank, cancelled receipts kept under their numbers
- **Bills and dues**: charges for all flats or for some, from a month on, bills with a UPI code, interest, reminders, each member's and each flat's account, sale of a flat in the middle of a year
- **Cash and bank**: cash book and bank books for several accounts, bank check against the statement, returned cheques, a sheet for counting the cash
- **Final accounts**: Receipt & Payment, Income & Expenditure and Balance Sheet in the form auditors use, with last year's figures, notes, ledgers and schedules, printed as one document
- **For the audit**: whether the books agree, the papers to hand over, the auditor's questions with answers from the books, the reply to audit remarks (Form O), dates to keep
- **Meetings and letters**: notices, minutes, the committee's yearly and monthly reports, no-dues and no-objection letters, recovery papers, share certificates, balance slips
- **Sharing**: reports as Word and Excel files, receipts and statements by e-mail or link, a page for each member with their own account
- **Years**: what is left at the end of a year goes over to the next one; an audited year is locked and prints as it was signed

## Tech Stack

- **Framework**: Next.js 16 (App Router), React 19, TypeScript
- **Styling**: Tailwind CSS 4
- **Sign-in**: Firebase Authentication (e-mail and password, by invitation)
- **Database**: Firebase Realtime Database, protected by `database.rules.json`
- **Files**: Word files are written by the app itself (`src/lib/docx.ts`), Excel files with ExcelJS

## Prerequisites

- Node.js 22 or newer
- A Firebase project with a Realtime Database
- Java 11 or newer, only for the tests of the database rules

## Installation

1. **Clone the repository and install**

   ```bash
   git clone <repository-url>
   cd home_housing
   npm install
   ```

2. **Set up Firebase** at [console.firebase.google.com](https://console.firebase.google.com)
   - Authentication → Sign-in method: switch on **Email/Password**
   - Realtime Database → create a database, then publish `database.rules.json` under **Rules**
   - Project settings → Your apps: copy the web app's configuration

3. **Fill in `.env.local`** in the project's folder. The repository has this file: replace the values in it with your own project's

   ```
   NEXT_PUBLIC_FIREBASE_API_KEY=your_api_key
   NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your_auth_domain
   NEXT_PUBLIC_FIREBASE_PROJECT_ID=your_project_id
   NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=your_storage_bucket
   NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
   NEXT_PUBLIC_FIREBASE_APP_ID=your_app_id
   NEXT_PUBLIC_FIREBASE_DATABASE_URL=your_database_url
   ```

4. **Name the super admin**: create the account in Firebase (Authentication → Users → Add user), put its uid in `src/lib/superAdmin.json`, run `node scripts/database-rules.mjs` and publish the rules again

## What the database holds

| Path | What it is |
|---|---|
| `societies/{id}` | Name, address, registration and payment details, who may use it (`invites`, access) |
| `societies/{id}/accounts` | Where the heads go, funds, bank accounts, assets and other lines of the balance sheet; `records` holds facts about the society, meetings, audit remarks, dates, papers and answers for the auditor |
| `societies/{id}/fds`, `/vendors`, `/portal` | Fixed deposits, vendors, settings of the members' pages |
| `financialYears/{id}` | One year: charges, bills, interest rule, last year's figures (`openingBalances`), members' opening dues and dues written off, adjustments, rates and costs of the assets, budget, bank check, notes to the accounts, the auditor; once it is locked, `lock` and `chartSnapshot` (its setup, and what its papers print from outside the year) |
| `members/{id}` | One record for each flat's owner, with shares and nominations |
| `transactions/{id}` | One receipt or payment, linked to its society and year |
| `auditLog/{societyId}` | Who changed what and when; entries can only be added |
| `publicStatements`, `memberPortal`, `userInvites` | What members see by link or after signing in, and invitations |

Amounts are rupees, dates are milliseconds. What may be read and written by whom is in `scripts/database-rules.mjs`, which writes `database.rules.json`.

## Running the Application

### Development Mode

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) to view the application.

### Production Build

```bash
npm run build
npm start
```

### Unit Tests

```bash
npm run test:unit
```

Runs the tests in `tests/unit` (dues, interest, bills, accounts, statements, bank check, TDS, budget, papers and more) with Node's own test runner. Needs Node 22 or newer; nothing else to install.

### Database Rules Tests

`database.rules.json` is built by `scripts/database-rules.mjs`: change the script, not the JSON. To check the rules:

```bash
npm run test:rules
```

This rebuilds the rules, starts the Realtime Database emulator with a demo project (never your real database) and runs the tests in `tests/rules`. It needs Java 11 or newer. The first run downloads the emulator (34.5 MB) into `~/.cache/firebase/emulators`.

## Project Structure

```
src/
├── app/                      # Pages (Next.js App Router)
│   ├── page.tsx, login/      # Front page and sign-in
│   ├── home/                 # List of societies (super admin)
│   ├── m/[token]/, my/       # A member's statement by link, and the member's own page
│   └── society/[id]/
│       ├── page.tsx          # The society: its years, details, people with access
│       ├── members/, activity/
│       └── year/[yearId]/    # Everything of one financial year
│           ├── transactions/ # Money in & out, receipts, vouchers
│           ├── demands/, bills/, ledger/, defaulters/, no-dues/, portal/
│           ├── cashbook/, bank/
│           ├── reports/, statements/, registers/, papers/
│           ├── audit/, meetings/, dates/
│           └── accounts/, last-year/, funds/, assets/, adjustments/, vendors/, budget/, heads/
├── components/               # Forms, dialogs and printed sheets
├── context/                  # Who is signed in, and what they may do
└── lib/                      # The bookkeeping, without any page code
    ├── memberDues.ts         # Charges, payments, interest and balances of members
    ├── accounts.ts           # Double entry: every account of the year
    ├── finalStatements.ts    # The three statements, once for screen, print, Word and Excel
    ├── yearChecks.ts         # The one list of checks
    ├── lockedYear.ts         # What a locked year keeps, so that it prints as it was signed
    ├── paper.ts              # Letters and forms, once for screen, print and Word
    └── audit.ts              # Saves changes together with the activity log
scripts/                      # Builds and tests the database rules
tests/                        # unit/ and rules/
```

## How to Use

### 1. Accounts are by invitation

Nobody can sign up on their own. The app has one **super admin**, the account whose Firebase uid is in `src/lib/superAdmin.json`. Only the super admin adds societies and invites people:

- **Members → Edit member**: save the person's e-mail and their **Post** (Chairman, Secretary, Treasurer, Committee member, or Member). Chairman, Secretary and Treasurer can keep the books; committee members can see them; members see only their own flat's account (Member portal).
- **Invite** (on the member, or on the Member portal page) creates the account and Firebase e-mails a link to set the password. People without a flat (the auditor) are added under **People with access** on the society page.
- Signed in, the super admin sees their societies. Everyone else goes straight into the society they help run, or to their own flat's account.
- **Forgot password?** on the sign-in page e-mails a link to set a new one.

One-time setup in the [Firebase console](https://console.firebase.google.com) (after the app is deployed):

1. **Realtime Database → Rules**: publish `database.rules.json` (they name the super admin too).
2. **Authentication → Templates → Password reset**: this e-mail is the invitation too. Suggested subject: `Set your password for %APP_NAME%`; message: `Hello, follow this link to set your password for your %EMAIL% account on %APP_NAME%: %LINK% If you weren't expecting this e-mail, you can ignore it.`
3. **Authentication → Settings → Authorized domains**: add the app's address, so the e-mail's Continue button leads back to it.

Firebase's free plan sends up to 150 of these e-mails a day.

To hand the super admin to another account, put its uid (Firebase console → Authentication → Users) in `src/lib/superAdmin.json`, run `node scripts/database-rules.mjs`, deploy, and publish the rules again.

### 2. Create a Society

- The super admin clicks **Add society** and enters the society's name and address, the secretary or another contact person, and a contact number
- Registration number, PAN, TAN, bank and UPI details are added on the society's page with **Edit details**

### 3. Add Financial Year

- Click on a society card to see its financial years
- Click **Add financial year** and choose the year: the list runs from the current financial year back to 1990-1991, and years already added can't be chosen again
- When the year before it is in the app, the new year is filled in from it: cash and each bank account, share capital, funds, assets after depreciation, unpaid bills, what each member owed or had paid ahead, and the depreciation rates. Charges to members, the budget and adjustments are each year's own and aren't copied by themselves: **Copy from FY …** in **Charges & interest** takes over last year's charges and interest, **Fill from last year** in **Budget** starts from its figures
- The copy is made once. If the older year is corrected afterwards, the newer one says so and **Bring forward** in **Last year's figures** copies the figures again
- An older year added after this one's opening figures were typed doesn't change them: the typed ones stay, **Last year's figures** lists what is still different, and the older year's income and expenditure fill the "last year" column once the two agree. When the app can't know whether the figures were typed or brought forward (years from before it kept this), it shows the older year's figures and asks which it was
- Deleting a year (owner only) first says what goes with it, and asks for the year to be typed when it has entries. **Activity → Put FY … back** brings it back with its entries; links and copies given to members have to be sent again

### 4. Manage Finances

- Click on a financial year. Its tabs are in the order they're used: **Summary**, **Money in & out**, **Bills**, **Member dues**, **Cash & bank**, **Reports**, **Year-end & setup**, **Audit**
- **Add income**: enter the date, receipt number, income head, who paid, payment method and amount. For a member with an e-mail, tick **E-mail the receipt**: once saved, your e-mail app opens with the receipt filled in; press Send
- **Add expense**: enter the date, amount, expense head, who was paid, the bill and the payment method. A head is chosen from the list or typed; when a name of your own doesn't say it, the form asks what the money is: an expense, something bought to last, a deposit or loan that comes back, or paid out of a fund
- **Receipt numbers** go on from one year to the next: the form shows the last number and offers the one after it. Numbers with the year in them (12/2025-26) begin again. Payment vouchers have a series of their own
- **Cash & bank → Cash book** prints the bank and cash books month by month ("PDF" is the same print: choose "Save as PDF"). **Count the cash** makes a sheet of the notes and coins in hand, compared with the cash book, for the Secretary and the auditor to sign
- **Cash & bank → Bank check** compares each account with the bank, month by month. Type the balance of the statement, passbook or bank's certificate, or import the bank's file (CSV or .xlsx). Several entries can be one line of the bank, such as a cheque for several months: they are marked together. A line the books have with another amount or date is named, to be compared. A month that agrees stays as it is: to change it, first empty its bank balance and save. Cheques stay on the list until the bank has passed them, also in later years
- A cheque of last year that the bank returns this year: in **Bank check** press **Returned by the bank** beside it, or **Enter the return** below the list when it isn't there. Last year stays as it is; the member owes again what the cheque had paid. A cheque of this year is marked with **Cheque bounced** beside its receipt in **Money in & out**

### 5. Manage Members

- Members belong to the society, the same list for every financial year: open the society and click **Members**
- **Add member**: enter the flat number and name; wing, contact number and e-mail are optional
- **One record for each flat**: joint owners go into one record with both names. A second member of the same flat at the same time isn't taken, since both would be billed for it
- **Transfer flat** (a sale) charges each owner for their own months and asks whether the seller's balance is settled with the seller or goes to the new owner, and whether the share certificate goes with the flat. Until it does, the shares stay counted under the seller. A sale dated in a locked year says what to change by hand in the year after
- Members with entries, and former owners, can't be deleted: they stay in the records
- **Locking a year** (**Lock this year after the audit**, at the foot of its pages, for the owner; **Unlock** asks for a reason) stops changes to it and keeps what its papers print from outside the year: the members and their shares, the deposits, the "last year" column, the rates and costs of the assets, the society's name and address, cheques still on the way. It goes on printing as it was signed, whatever is changed later. A year locked without such a list reads today's members; the app asks before a change that would alter one and names the year
- **Registers** (in the year, under Reports): give the members their numbers once; the share register says whether it agrees with the share capital in the balance sheet
- **No dues letter** (in the year, under Member dues): prints only when the member owes nothing on the chosen date, the interest since the 1st of that month included, and only once last year's dues are brought forward. Dues that were written off are named with their day, not called paid

### 6. Reports as Word files

- **Reports → All reports** lists every report once, in the order an auditor asks for them
- **Reports → Statements & checks** has the receipts and payments of a month or the year (a running year up to today), and the lists **Receipts given** and **Payment vouchers** in the order of their numbers, for the auditor to compare with the counterfoils and bills. On those two tabs, and for the receipts and payments of one month, Word and Excel make a file of that list only; on the others a file with everything, the checks included
- **Word file** beside a report opens it and downloads it as a .docx (Microsoft Word, Google Docs, WPS Office); its page has Word and Excel buttons with the same figures. Bills, vouchers to sign and the no dues letter are only printed; the schedule of assets is in the file of the final accounts. Most letters and papers have a Word file, to change the words; the income-tax working and every flat month by month have Excel too
- **Sample Word file** shows what the reports look like with made-up figures; the same sample is in `docs/sample-reports/`

### 7. Year-end Reports

- **Year-end & setup → Final accounts** has the Receipt & Payment A/c, the Income & Expenditure A/c and the Balance Sheet, set out with two sides like the auditor's, the trial balance and the ledger of each account. Below the statements are the notes to the accounts and the auditor's name, number and UDIN, printed where they sign
- **Print all** makes one document of them, with the trial balance, the schedules, the members' dues, the ledger of every account, and the bank and cash books month by month (choose "Save as PDF" in the print window to keep it as a file). **What to print** chooses the parts; each member's account, and the auditor's lists "Do the books agree?" and "Papers to hand over" in front, are printed only when ticked
- **Assets & depreciation** lists what the society owns and uses for years, on the written-down value method. Every asset's rate and amount can be changed, the one figure older balance sheets give for all assets included; an amount typed by hand is for that year only, and a rate stays from that year on. Land is kept at cost. Money is never listed there: members' dues, deposits, shares, bank balances and funds don't wear out. A new asset is chosen from usual names (Battery, Borewell pump, Lift inverter machine, Cupboard …) or given a name of its own, here or in the last-year balance sheet form, with its depreciation in % a year beside it. The rate proposed is the one the society already uses for such a thing, else the usual one; the auditor's rate can always be typed. A cost carried forward (a big repair, a water meter) can be kept without depreciation. **Bought** on an asset's line moves what was paid for it out of the year's expenses into the asset. **Sold** on an asset's line takes its value out: only the difference from the money received is a loss or a profit. The original cost, where it is typed, is printed in the schedule with the depreciation so far
- **Last year's members' dues received this year** are entered in **Add income** under "Previous Year Member Dues" (or, for a member who owed something on the first day, under the usual head: the oldest dues are cleared first). The Income & Expenditure account shows them with the money received from members, adds this year's dues and takes last year's off again, so that the total is what members were charged for the year: they were last year's income already. The balance sheet's "Members' dues" is last year's figure, less what was received, plus this year's dues. This works for dues entered member by member and for dues that last year's balance sheet has as one amount; what comes in above them is income of the year
- **F.D. interest**: what the bank pays into the bank account or in cash is a receipt under "F.D. Interest Received". Interest that stayed in the deposit when it was renewed is "F.D. Interest on Renewal", in **Add income** or with **Renew** in the F.D. register: it is income and is added to the fixed deposits, but isn't in the cash or bank book or in Receipt & Payment, since no money came in. It is saved as an adjustment; the old deposit is closed in the register and the new one added. Interest the bank added during the year is entered in **Funds & FDs**, deposit by deposit and before tax, once the year is over. **Closed** takes the amount the bank paid and enters the deposit ("F.D. Closed") and its interest apart. **Closed** and **Renew** leave out the interest the books already have and take the tax the bank held back; interest of a deposit held for a fund goes to that fund. Either, pressed by mistake, is undone with **Open again**, which takes its entries out too
- **Fixed deposits by receipt**: the balance sheet lists each deposit under "Investments (fixed deposits)" with its receipt number and its two dates, last year's amount beside this year's. Last year's are entered in **Last year's figures → Change the balance sheet → Add an F.D. receipt**, a new one with its payment in **Add expense** under "Fixed Deposit"; both go into the F.D. register (`societies/{id}/fds`), where **Renew** gives a deposit its new number and dates and **Closed** ends it. What the register doesn't explain is printed as "Other deposits and interest added", or as "Interest added to these deposits" when it can only be that, and the page says what is left to list. When the register comes to more than the books, their one figure is printed
- **Members' dues by kind** (maintenance, building repair fund, shed …): each kind has its own line under "Members' dues", last year's figure beside this year's, and one total. This year's kinds are the charges; last year's are chosen from a list or given any name of your own, either as one amount each (**Last year's figures → Change the balance sheet → Add members' dues**) or member by member, with a column for each kind (**Enter the list → Add another kind of dues**; kept as `memberDues/{memberId}/openingParts`). Kinds are matched by name, so "Maintenance" and "Maintenance dues" are one line. Money received for last year's dues says which kind it is for when there are several. **Bring forward** carries the kinds into the next year, and **Print all**, Word and Excel have the list "Members' dues by kind". Where it isn't known what last year's dues were for, the dues stay one amount with its workings
- **Last year's figures** holds everything a year takes from the one before it: last year's balance sheet (which is this year's opening balances, cash and bank included), its income and expenditure, and what each member owed. Type them once from the printed accounts, or press **Bring forward** when last year is kept in the app. The Income & Expenditure A/c is typed in its two printed lines (as per last balance sheet, current year), each a surplus or a deficit; if the two sides then differ, the gap is shown as "Difference in opening balances" until it is put right. Left empty, it is worked out. When both statements are typed, the result of the year is compared with "Current year"; when last year is kept in the app, its closing balances are listed beside this year's opening ones. Receipts of last year linked to no member are named, and go over as "Receipts not linked to a member" if they stay so. A fund or item can be removed only when no year uses it. Every heading of the form has its own **Add** button for a line the printed balance sheet has and the form doesn't; the line then stands under that heading in the balance sheet, this year and the next. Share capital, funds and other balance-sheet items are on the same tab
- **Last year's own expense names** ("Festival exp") are offered in **Add expense** above the usual heads, from the typed figures or from last year's own books. A payment under such a name prints on the same line as last year's figure. Provisions aren't offered there: they are paid under the expense they were for
- **Provisions for the year** (audit and accounting fee, education fund, sinking fund, a bill not yet paid): **Adjustments → Add provisions**, also linked under the Income & Expenditure account. One form lists last year's provisions with their figures beside a box for this year's. Each is booked on the last day of the year as expenditure, on the same line as last year's, and touches neither cash nor bank. A fee or bill then stands under "Outstanding liabilities & provision" until its payment is entered the year after; a sinking fund contribution is added to the fund. The form says when the year already has an amount for the same thing, so that nothing counts twice. The amounts are for the committee and the auditor to decide. **Add adjustment** has ready forms for the rest: paid or received for next year, income not yet received, tax the bank held back, money to or from a fund, an expense or income of an earlier year
- **Bad and doubtful debts** (money owed to the society, mostly members' dues, that may never come) are a line of the same form. The amount is expenditure of the year, printed just before depreciation as in Form N, and is kept in the "Bad and doubtful debts reserve" among the funds; the members' dues stay in full, and nothing goes through cash or bank, so it isn't in **Add expense**. The form shows what members owe and what the reserve holds already: only what is needed above that is added. A debt that isn't a member's is given up in **Add adjustment → Other**, against the reserve and "Bad debts written off"
- **Writing off a member's dues**: open the member in **Member dues → Each member's account** and press **Write off dues**. Rule 49 and the model bye-laws allow it only once the general body has agreed and the auditor has certified that the money can't be recovered (and the Registrar has approved, unless the society was classed A or B at its last audit and its reserve for bad debts covers the amount), so the form asks for the meeting's date and the certificate. The amount is taken out of the "Bad and doubtful debts reserve" as far as it goes (the form asks for a provision first when that is short); the rest is this year's expenditure, "Bad debts written off", or comes out of the Reserve Fund. No cash or bank entry and no receipt is made. The member's ledger shows it from that day, interest on it stops, and the arrears lists, final accounts, reports, Tally export and next year's opening dues all follow. **Undo** on its row in the ledger takes it back while the year is open. It is kept with the member's dues, `memberDues/{memberId}/writeOffs`. **Take off interest**, beside it, lets a member off interest on late payment by a resolution of the committee: the bills stay owed, and this year's interest income is less by it; interest of an earlier year is an expense, "Interest on dues given up"
- **Unpaid bills and provisions of last year** ("Outstanding liabilities & provision") stay in the balance sheet, each under its name, until they are paid. **Last year's figures** lists them with what was paid and what is left. A payment entered under the same expense head (or under the item's own name) clears last year's amount first and isn't this year's expense; only what is paid above it is. An amount that needn't be paid any more is taken out with **Not payable**, which books it as this year's income "Liabilities written back". Years locked before this keep the figures they were audited with
- **Income & expense heads** says where each head goes: income or expenditure, a fund, or the balance sheet. A new place counts from the year being viewed; earlier years that aren't locked keep the old one, and so does a later year where the head has another place, unless you choose to change them too
- **Vendors & TDS** works out TDS from the bill (without its GST, when the bill shows it separately), so bill, TDS and amount paid always add up. TDS of March paid in April counts for March. The list for the quarterly statement (Form 26Q; Form 140 from FY 2026-27) is on the page and in its Excel file. A vendor with payments in any year isn't deleted, only marked as no longer used

### 8. For the Auditor, Meetings and Letters

Everything here is filled in from the books; what they don't know prints as a line to write on, and the page says where to enter it. What is typed once (facts about the society, meetings, remarks, dates) is kept under `societies/{id}/accounts/records` and can still be changed when the year is locked. The dates, limits and forms follow the rules for Maharashtra and are a reminder, not legal advice.

- **Audit → For the auditor** has four lists. *Do the books agree?* puts thirteen pairs of figures side by side, such as the cash book and the cash counted on the last day, and says for a difference what usually causes it and where to put it right. *Papers to hand over* is the audit file in folders: what the app prints, and what to tick when it is there. *Auditor's questions* has the questions of audit Forms 1 and 28 with answers from the books, to correct in their boxes. *Audit remarks* keeps each remark with the society's reply until it is put right, and prints the reply (Form O)
- **Audit → Meetings**: enter a meeting once, an annual one with the year whose accounts it takes up; its notice, a draft of the minutes and the list for the auditor are made from it
- **Audit → Dates to keep** lists what falls due for the year, from the fire certificate in July to the income-tax return, with the day it was done. What the books show is marked as done by itself. The next two dates stand on the Summary
- **Reports → Letters & papers** has the rest: the month's report for the committee with the payments to approve; every flat month by month; balance slips to sign and give back; the committee's yearly report; the property register (Form X-1) and the list of equipment; the letter to the bank; the working for the income-tax return; journal vouchers; handing over charge; the papers to recover old dues; the no-objection letter; share certificates
- **Full copy of the books**, on the same page, saves a year in one Excel file to keep outside the app: on 31 March, after the audit, and before the committee changes

## Changing things

- **Heads of income and expense** need no programming: type a new name in the entry form, and choose where it goes in Year-end & setup → **Income & expense heads**. The usual ones are in `src/lib/transactionHeads.ts`
- **Limits and rates** (cash in hand, cash payments, interest cap, TDS) are guidance and never stop anyone; only an interest rate above 21 % isn't taken. They are in `src/lib/yearChecks.ts`, `src/lib/entryDetails.ts`, `src/lib/memberDues.ts` (interest) and `src/lib/tds.ts` (`tdsRule`, by year): check them when the law changes. The rates of income tax are by year in `src/lib/incomeTax.ts`; a year without them prints empty lines
- **How a year was audited must not change**: when a figure is worked out in a new way, raise `CHART_DEFAULTS` in `src/lib/accounts.ts` and keep the old way for years locked with a lower number
- **Look**: `src/app/globals.css`

## Troubleshooting

- **"Permission denied" when saving or opening a page**: the published database rules are older than the app. Publish `database.rules.json` again
- **"Index not defined"**: the same cause; the indexes are part of the rules
- **The invitation e-mail doesn't come**: look in the spam folder, and check Authentication → Templates and → Settings → Authorized domains
- **A page stays empty after an update**: reload it; the browser may still have the old version

## Deployment

Any host for Next.js will do. With [Vercel](https://vercel.com): connect the repository, add the variables of `.env.local`, and deploy. After a change of `database.rules.json`, publish the rules in Firebase too.

## Security

- `.env.local` holds the keys of the web app; service-account keys never belong in the repository
- The database rules, not the pages, decide who may read and write. `npm run test:rules` checks them
