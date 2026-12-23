# Feature research and roadmap

Housing Society Manager – research done in December 2026 from two angles:
an Indian chartered accountant who audits co-operative housing societies,
and a developer who has to build it on this codebase (Next.js + Firebase
Realtime Database, single-entry cash book + member dues engine).

---

## 1. What the research says

### Law and tax (what a society must do)

| Topic | Finding | Source |
|---|---|---|
| Bills | A society cannot collect dues without a bill / demand notice that shows each charge head separately. | [Moneylife](https://moneylife.in/article/housing-society-problems-and-solutions-clarifying-maintenance-cycles-bills-and-penalties/79502.html), [taxguru](https://taxguru.in/corporate-law/type-service-charges-coop-society.html) |
| Chargeable heads (Maharashtra, 2026) | Rule 106C-12 lists 13 heads (service charges, property tax, water, lift, parking, interest on defaults, loan repayment, non-occupancy, insurance, lease rent, N.A. tax, fund contributions, other GB-approved) and how each is split. In force from June 2026. | [SocietySewa](https://societysewa.in/co-operative-housing-rules-2026/maintenance-charges-apportionment), [KS&K](https://ksandk.com/real-estate/maharashtra-co-operative-societies-amendment-rules-2026/), [CalcGuru](https://calcguru.in/maharashtra-housing-society-rules-2026/) |
| Interest on late payment | Rate is fixed by the general body; **maximum 12 % simple interest p.a.** under Rule 106C-12 (earlier 21 % under model bye-law 71/72). No compounding. | [Re-mumbai](https://remumbai.in/2026/08/04/maharashtra-caps-housing-society-late-payment-interest-at-12-societies-asked-to-revise-recovery-rules/), [101Society](https://blog.101society.com/post/2026/07/31/maharashtra-reduces-housing-society-default-penalty-to-12-what-every-homeowner-should-know), [Moneylife](https://www.moneylife.in/article/housing-society-problems-and-solutions-interest-on-delayed-payments-and-who-can-join-the-committee/77138.html) |
| Grace period | Monthly bills: 15 days to pay before interest can start; longer cycles: one month. Formula used in practice: principal × rate × days / 365. | [Moneylife](https://moneylife.in/article/housing-society-problems-and-solutions-clarifying-maintenance-cycles-bills-and-penalties/79502.html), [Mygate](https://mygate.com/blog/housing-society/late-payment-interest-calculation/) |
| Funds | Sinking fund ≥ 0.25 % and repair & maintenance fund ≥ 0.75 % of construction cost per flat per year (Rule 106C-11); non-occupancy charges ≤ 10 % of service charges. | [CalcGuru](https://calcguru.in/maharashtra-housing-society-rules-2026/), [SocietySewa](https://societysewa.in/news/what-the-2026-maharashtra-co-operative-housing-society-rules-change-a) |
| Recovery | Dues recovered through the Registrar (Form Y-6, s.154B-29) as arrears of land revenue. A member in default for more than 3 months cannot be on the committee. | [KS&K](https://ksandk.com/real-estate/maharashtra-co-operative-societies-amendment-rules-2026/) |
| GST | Exempt if maintenance ≤ ₹7,500 per month per flat **or** the society's turnover ≤ ₹20 lakh a year; otherwise 18 % on the **whole** amount (Circular 109/28/2019). | [CBIC circular](https://cbic-gst.gov.in/pdf/circular-cgst-109n.pdf) |
| TDS | From 1 April 2026 the Income-tax Act 2025 applies (section 393 table). Contractors (security, housekeeping, lift AMC): 1 %/2 % above ₹30,000 per bill or ₹1,00,000 a year. Professionals (auditor, lawyer, architect): 10 % above ₹50,000 a year. Deposit by the 7th; quarterly returns. TAN needed. | [CalcGuru](https://calcguru.in/tds-for-housing-societies/), [NoBrokerHood](https://www.nobrokerhood.com/blog/tds-on-housing-society/) |
| Income tax | Member contributions are outside tax (mutuality); bank interest, mobile-tower rent and other non-member income are taxable unless s.80P-type relief applies. | [housing.com](https://housing.com/news/housing-societies-principle-mutuality-taxation-receipts) |
| Audit | Yearly statutory audit (s.81); auditor asks for receipts & payments account, income & expenditure account, balance sheet, bank reconciliation, member ledger, defaulter list, fund and investment registers, TDS records. Common objections: missing receipts/vouchers, bank reconciliation done only yearly, sinking fund used for running costs. | [Mygate audit checklist](https://mygate.com/blog/housing-society/housing-society-audit-checklist/), [CalcGuru](https://calcguru.in/housing-society-audit-checklist/), [WIRC-ICAI](https://old.wirc-icai.org/images/material/Step-step-approach-coop-soc-audit%2010062017.pdf) |

> All of the above is from secondary sources (law-firm and vendor blogs,
> Moneylife columns). The app shows rates and limits as **settings with
> guidance**, never as hard-coded law, so a society can follow its own
> bye-laws and state rules.

### Treasurer's real work (monthly)

Bill every flat → collect → give a receipt → chase defaulters (apply interest
fairly) → bank reconciliation → pay vendors (deduct TDS) → report to the
committee (billed vs collected, expenses, balances, dues). Source:
[Mygate treasurer checklist](https://mygate.com/blog/housing-society/treasurer-monthly-checklist/).
Pain points: "no clear list of defaulters or total outstanding",
"applying late-payment interest to some defaulters and not others"
([NoBroker](https://www.nobrokerhood.com/blog/smart-billing-and-finance-management/),
[Mygate](https://mygate.com/blog/housing-society/late-payment-interest-calculation/)).

### Competitors

| Feature | ADDA | NoBrokerHood | Mygate | Vyapar | **This app (before)** |
|---|---|---|---|---|---|
| Maintenance bills | ✓ | ✓ | ✓ | ✓ | ✗ (dues only) |
| Multi-head / per-flat amounts | ✓ | ✓ | – | – | ✓ |
| Late-payment interest | ✓ | ✓ (simple/compound) | – | manual | ✗ |
| Receipts | ✓ | ✓ | ✓ | ✓ | ✗ (number only) |
| Reminders (WhatsApp/SMS) | ✓ | ✓ | – | ✓ | ✗ |
| Defaulter ageing | ✓ | ✓ | claim | – | ✗ |
| Member ledger | ✓ | ✓ | – | ✓ | ✓ (member and flat-wise) |
| Flat transfers mid-year | – | – | – | – | ✓ |
| Receipts & payments / I&E / balance sheet | ✓ | ✓ | ✓ | ✓ | ✗ (cashbook only) |
| Bank reconciliation | ✓ | ✓ (auto-match) | claim | ✓ | ✗ |
| GST / TDS help | ✓ / – | ✓ / ✓ | claim | ✓ | ✗ |
| Fund segregation, FD register | – | ✓ | claim | – | ✗ |
| Audit trail, roles | ✓ | read-only CA role | – | ✓ | ✗ |
| Year-end carry forward | – | – | – | ✓ | member dues only |

Sources: [ADDA](https://ind.adda.io/society-accounting-software),
[ADDA blog](https://blog.ind.adda.io/2024/08/features-of-society-accounting-software/),
[NoBrokerHood](https://www.nobrokerhood.com/solutions/society-accounting-system),
[Mygate](https://mygate.com/blog/housing-society/best-society-accounting-software/),
[Vyapar](https://vyaparapp.in/free/small-business-accounting-software/cooperative-housing-society).
These are the vendors' own claims.

**Where this app already wins:** per-flat demand amounts, correct handling
of a flat sold mid-year (seller/buyer months, settle or carry balance),
flat-wise ledgers, simple UI. **Where it is behind:** everything in the
monthly cycle after "set demands" – bills, interest, receipts, reminders,
statements for the auditor.

---

## 2. Plan

### Phase 1 – the monthly cycle + audit basics (built, December 2026)

Where to find it: **Billing → Bills** and **Billing → Demands & interest**,
**Ledger → Defaulters**, **Reports**, the printer button on income entries in
**Transactions**, and **Society details** on the society page.

| # | Feature | Why (research) | How (this codebase) |
|---|---|---|---|
| 1 | **Society details** – registration no., state, GSTIN (optional), bank account, IFSC, UPI ID, signatory | Needed on every bill and receipt; state decides which rules to show | Extra fields on `societies/{id}`, edited on the society page |
| 2 | **Interest on late payment** – rate (off by default), grace days (15), start date, payment order, general-body resolution, preview per flat before saving | State rules (12 % cap in Maharashtra), top competitor feature, fairness complaint | Setting per FY at `financialYears/{id}/interest`. Engine in `memberDues.ts`: simple interest on overdue **bills only**, daily ÷ 365, one line per month in whole rupees. Quarterly/yearly bills get at least a month. Bounced cheques cancel their payment. Interest carried forward (opening balance or flat transfer) never earns interest. |
| 3 | **Maintenance bills** – pick a month, print/PDF all bills or one | A bill with heads is required before collecting | *Bills* page under a new **Billing** tab. Each bill: bill no., date, due date, previous balance, interest, this period's charges by head, total payable in figures and words, bank/UPI details, interest terms. Same numbers as the ledger. |
| 4 | **Receipts** – printable receipt for every income entry; next receipt no. suggested; duplicate numbers warned | Auditor's first ask; competitors issue instantly | Receipt page opened from the Transactions list: amount in words (lakh/crore), mode, "subject to realisation" for cheques, balance after receipt. |
| 5 | **Defaulters & reminders** – outstanding with ageing (0–1, 1–3, 3–6, 6+ months), "over 3 months" flag, one-to-one WhatsApp reminder, Excel | "No clear list of defaulters"; committee-eligibility rule | *Defaulters* view next to Ledger. Payments set off against the oldest dues first to age what is left; upcoming bills ignored. Reminder opens WhatsApp with a ready message – the treasurer presses send. |
| 6 | **Reports** – Receipts & Payments account, member dues control account (with receipts not matched to any member), demand register (month × head), receipt-number check (gaps, duplicates) | First statements the auditor asks for; exact from today's data | New *Reports* tab. Excel and print. |
| 7 | **Checks** – interest rate above the state cap, GST test per flat (monthly equivalent ≥ ₹7,500 and turnover > ₹20 lakh), members with dues over 3 months | CA's year-round checklist | Panel on Reports, phrased as "please check", with the rule behind it. |
| 8 | **Year-end help** – Cashbook warns when opening cash/bank ≠ last year's closing, with a button to use it; carry-forward of member dues keeps the interest part separate | Treasurer task #1 every April | Cashbook and Ledger. |
| 9 | **Fix: reversed receipts** reduce cash/bank in the cashbook | An income entry marked *Debit* (bounced cheque) was added to the balance instead of taken off; Overview already subtracted it | Shared `cashEffect()` used by Cashbook, Overview and Reports. |

Navigation: Overview · Transactions · Cashbook · **Ledger** (Ledgers | Defaulters) ·
**Billing** (Bills | Demands & interest) · Members · **Reports** – still 7 tabs.

### Phase 2 – books an auditor can sign (built, December 2026)

Where to find it: **Accounts** (Final accounts | Funds & FDs | Adjustments |
Vendors & TDS | Budget | Setup), **Cashbook → Bank reconciliation**,
**Members → Registers**, **Activity** and **People with access** on the
society page, **Share link** on a member's ledger.

| # | Feature | Why (research) | How (this codebase) |
|---|---|---|---|
| 1 | **Activity log, roles and year lock** – who changed what, with before/after; owner, editor, viewer; lock a year after the audit | Auditors need a trail; a back-dated change after the audit undoes the audit | Every write goes through `saveChanges()` (`audit.ts`): the change and a line under `auditLog/{society}` in one atomic update. Role and lock come from the year layout; edit buttons hide for viewers and in locked years. |
| 2 | **Receipt cancellation, bounced cheques, issued bills** | Deleting receipts leaves gaps in the series; a bounced cheque must make the amount due again | Cancel keeps the number used and the entry counts nowhere. "Cheque bounced" adds a reversal with the same receipt number plus optional bank charges. Bills can be marked issued; later changes that alter a bill are flagged for re-issue. |
| 3 | **Bank reconciliation** | Auditor's second check after the cash book | Cheques count when marked cleared, UPI/transfers on the day. BRS for any month end; import a bank statement (CSV/xlsx) to match by amount, date, cheque no. or narration. `brs.ts`. |
| 4 | **Accounts engine, funds, FDs, adjustments** | An I&E and balance sheet need double entry, fund and asset data | `accounts.ts` turns entries, member charges, opening balances and adjustments into postings. Setup maps each head to income/expense, a fund or a balance-sheet item. FD register with maturity reminders. Year-end adjustments (outstanding, prepaid, accrued, depreciation, FD interest, fund transfers). |
| 5 | **Final accounts** – Income & Expenditure, Balance Sheet, Trial Balance, account ledgers | What the general body adopts and the auditor certifies | Read off the engine's balances, with checks (missing openings, negative investments, unpaired contra, unlinked receipts, unpaid TDS). Print and Excel. |
| 6 | **Vendors and TDS** – vendor register, TDS on expenses, monthly TDS due, 26Q dates | Societies are deductors under 194C/194J/194-I (s.393 from FY 2026-27) | `tds.ts`: rates and limits, catch-up once the yearly limit is crossed, 20 % without PAN, due dates and late interest. "TDS Paid" head; PAN/TAN in society details. |
| 7 | **Sharing, statement links, UPI QR** | Committee members and auditors need access; members want their own statement and an easy way to pay | Owner invites by email (verified email needed). A member's statement can be shared as a link that opens without signing in (`/m/{token}`), with Pay by UPI. QR on bills from a built-in encoder (`qr.ts`). |
| 8 | **Database rules** | The rules running on the Firebase project are looser than the repo's old file: the app reads whole lists of records there, which that file would refuse | `scripts/database-rules.mjs` writes `database.rules.json`: roles, locked years, append-only log, indexed reads, statement links readable only with the token. |
| 9 | **Budget, registers, Tally export** | Budget approved at the AGM; I/J/share/nomination registers are statutory; many auditors work in Tally | Budget vs actual per head (`budget.ts`). Registers from details stored on each member (`registers.ts`). Tally XML: ledgers with openings (one per member) and vouchers from the same postings, so Tally's trial balance matches (`tally.ts`). |

Navigation: Overview · Transactions · **Cashbook** (Cash book | Bank
reconciliation) · Ledger · Billing · **Members** (Members | Registers) ·
**Accounts** (6 pages) · Reports.

**Before relying on it**
* Publish `database.rules.json` to the Firebase project (run
  `node scripts/database-rules.mjs` after changing the script). Until then the
  looser rules on the project apply, shared access isn't enforced, and
  members can't open statement links.
* Enter last year's balance sheet figures in **Accounts → Setup** and the FDs
  held on 1 April, or the balance sheet shows negative investments.

### Phase 3 – built, except GST returns and bank auto-import

1. **Sending bills, receipts and reminders – built (December 2026), without a
   provider.** WhatsApp, SMS and e-mail buttons on bills, receipts, reminders
   and statement links open the treasurer's own app with the message filled
   in; the treasurer presses send (one-to-one, nothing goes out on its own).
   **Billing → Bills → Send list** ticks who was sent which month's bill and
   flags a bill that changed after it was sent; **Defaulters** records each
   reminder (when, how, amount). Members have an optional e-mail. Sending
   automatically in bulk would need an account with an e-mail/SMS provider
   (and DLT registration for SMS in India) and the members' consent.
2. **Member portal with sign-in – built (December 2026).** **Members →
   Member portal** publishes each member's statement for the year under the
   e-mail saved for them, shows whose statement changed since it was
   published, and sends invitations by WhatsApp, SMS or e-mail. Members sign
   up with that e-mail, verify it, and see their flats on the home page:
   each statement with what is due that day, a UPI link to pay, and tabs for
   earlier years published. The database lets only that verified e-mail read
   the copies, and takes copies only for the e-mail saved on the member.
   Deleting a society, year or member, or changing a member's e-mail, takes
   its copies (and statement links) down. Publishing needs the updated
   `database.rules.json` published in Firebase.
3. **GST returns** for societies above the limit (GSTR-1/3B working).
4. **Auto-import from the bank** – needs registration as an account
   aggregator user (FIU); not practical for this app. Statement import
   (CSV/xlsx) covers it.
5. **Tests in the repository** – unit tests built: `npm run test:unit` runs
   12 files (about 450 checks: member dues and flat transfers, flat-wise
   ledger, interest, bills and reports, bank reconciliation, accounts, TDS,
   Tally export, budget and registers, UPI/QR/statement links, sending) with
   Node's own test runner and the project's TypeScript – nothing extra to
   install (Node 22 or later). `npm run test:rules` tests the database rules
   on the Firebase emulator (75 tests: roles, locked years, activity log,
   sharing, statement links, member portal, deleted societies); it needs
   Java 11 or newer.

### After the phases – invitations, posts and e-mailed receipts (December 2026)

1. **Accounts by invitation only.** No sign-up page: the admin invites an
   e-mail, the app makes the account and Firebase e-mails a link to set the
   password (Firebase's free plan sends up to 150 a day; its sign-in-link
   e-mail, 5 a day, was too few). An account nobody invited opens nothing,
   and only the one super admin (its uid in `src/lib/superAdmin.json`,
   written into the database rules) adds societies. Turning sign-up off in Firebase itself would need a server
   with the Admin SDK to make accounts; not needed while the rules give
   uninvited accounts nothing.
2. **Posts.** Each member can be Chairman, Secretary, Treasurer, Committee
   member or Member. Chairman, Secretary and Treasurer keep the books,
   committee members see them, members see their own flat. Only the admin
   gives posts; access follows the post (and the member's e-mail) in the
   same save, and Members shows when it no longer matches (a member left,
   an e-mail changed).
3. **Straight in.** People who help run one society open it at its newest
   year; members with one flat open its account.
4. **E-mail the receipt.** Recording income from a member with an e-mail
   offers a tick box; once saved, the treasurer's e-mail app opens with the
   receipt filled in. Sending without a person pressing Send would need an
   e-mail provider and a server.

### Simpler for everyday users (December 2026)

1. **Tabs in the order they're used**, in plain words: Summary, Money in &
   out, Bills, Member dues, Cash & bank, Reports, Year-end & setup.
2. **Members on the society's page**, one list for every year (the old
   address forwards there). Wing and contact number are optional.
3. **Word reports in one place.** Reports → All reports lists every report
   by when it's needed; each downloads as a Word file (made in the browser,
   no extra package) with the same figures as its Excel file, and a sample
   with made-up figures shows what they look like.

### Several bank accounts (December 2026)

**Cash & bank → Add bank account.** Until a second account is added,
everything looks and works as with one. From then on, money received or paid
by cheque, UPI or bank transfer asks which account it went through, and each
account has its own opening balance, bank book, bank check (reconciliation)
and line in the reports, balance sheet and Tally export; together they always
come to the total bank balance. Entries made before belong to the account the
society already had (`banks.ts`), so no old record changes. Money moved from
one account to another is entered twice under Contra, like cash put into the
bank. An account can be removed only while nothing is recorded under it.

### Year-end reports as the auditor sets them out (December 2026)

**Year-end & setup → Final accounts** opens with the Receipt & Payment A/c,
and shows it, the Income & Expenditure A/c and the Balance Sheet with two sides
next to each other, last year's figures beside this year's, and places to sign.
The layout is decided once, in `finalStatements.ts`, for the screen, the print,
Word and Excel; the figures are those of `accounts.ts` as before.

* Last year's column comes from that year's books. When that year isn't in the
  app, its income and expenditure can be typed once from the printed account
  (`financialYears/{id}/lastYearFigures`); the balance sheet uses the opening
  balances from Setup.
* **Print all** makes one document: the three statements, the trial balance,
  the ledger of every account, and the bank and cash books month by month
  (`books.ts`, shared with the Cash & bank page). Bank and cash ledgers show
  the total of each month, as every entry is in the monthly books.

---

## 3. Review of the plan (what changed after re-thinking)

A second review, done as the society's auditor, changed the plan as follows.

**Accounting fixes built into the interest engine**
* *No interest on interest – ever.* The year-end carry-forward now stores the
  unpaid-interest part (`openingInterest`) separately, and a flat sold with
  its balance hands the buyer the seller's bills with their own due dates.
  Without this, next year (or the buyer) would be charged interest on interest.
* *Grace by bill type.* Quarterly, half-yearly and yearly bills get at least a
  month to pay, monthly and one-time bills the grace days.
* *Payment order is a setting.* Practice differs (bye-laws, Contract Act
  s.59–61). Default: bills first (member-friendly); "interest first" can be
  chosen and is stated on bills.
* *Bounced cheque = never paid.* A reversal with the same receipt number
  cancels the payment for interest, so interest is not under-charged.
* *Whole rupees*, paise carried to the next month.

**Scope changes**
* Added: member dues control account and demand register (the auditor's
  first check that member ledgers agree with the cash book), receipt-number
  gap/duplicate check.
* Narrowed: compliance panel keeps only checks the data can really support
  (interest cap, GST per flat, 3-month defaulters). The TDS check moves to
  Phase 2 because heads mix vendors and non-contractor payments.
* Rule numbers and the 12 % cap are shown only when the society's state is
  Maharashtra; elsewhere the app says "as fixed by your general body".
  Secondary sources disagree on the 2026 rules' start date.
* Balance sheet and I&E stay in Phase 2: the app has no fund, asset or
  investment data yet, so an automatic balance sheet would mislead.
* Issued-bill snapshots and year lock moved to the top of Phase 2. They write
  new records and touch every page; bills in Phase 1 are always computed from
  the ledger and say "as on" the date printed.

**UX rules**
* Interest is off until the society sets a rate; the settings show a preview
  of interest per flat before saving.
* Pages never show a bare "Due": bills show *Previous balance*, *Interest*,
  *This bill*, *Total payable*.
* "Over 3 months" is worded as "please verify under your bye-laws".
* Reminders go one-to-one only – no defaulter lists in groups (DPDP Act 2023).
