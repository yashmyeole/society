# Housing Society Manager

A modern, full-stack application for managing housing society finances and members. Built with Next.js, Firebase, and Tailwind CSS.

## Features

- **User Authentication**: Secure Firebase authentication with login and signup
- **Society Management**: Create and manage multiple housing societies
- **Financial Tracking**:
  - Income tracking with receipts and transaction methods
  - Expense tracking with categorized reasons
  - Dual-panel view for income and expenditure
  - Real-time balance calculations
- **Member Management**: Add, view, and manage society members
- **Multi-Year Reports**: Organize finances by financial years
- **Responsive Design**: Beautiful UI that works on all devices

## Tech Stack

- **Frontend**: Next.js 16+ with TypeScript
- **Styling**: Tailwind CSS
- **Authentication**: Firebase Auth
- **Database**: Firebase Firestore
- **State Management**: React Hooks + Context API

## Prerequisites

- Node.js 18+ and npm
- Firebase account with a Firestore database
- Environment variables configured

## Installation

1. **Clone the repository**

   ```bash
   git clone <repository-url>
   cd home_housing
   ```

2. **Install dependencies**

   ```bash
   npm install
   ```

3. **Configure Firebase**
   - Create a Firebase project at [console.firebase.google.com](https://console.firebase.google.com)
   - Enable Authentication (Email/Password)
   - Create a Firestore database in production mode
   - Copy your Firebase config credentials

4. **Set up environment variables**
   Create a `.env.local` file in the project root with your Firebase credentials:
   ```
   NEXT_PUBLIC_FIREBASE_API_KEY=your_api_key
   NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your_auth_domain
   NEXT_PUBLIC_FIREBASE_PROJECT_ID=your_project_id
   NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=your_storage_bucket
   NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=your_sender_id
   NEXT_PUBLIC_FIREBASE_APP_ID=your_app_id
   NEXT_PUBLIC_FIREBASE_DATABASE_URL=your_database_url
   ```

## Database Schema

### Collections

1. **societies**
   - id (auto)
   - name
   - address
   - ownerName
   - contactNumber
   - userId (reference to user)
   - createdAt

2. **financialYears**
   - id (auto)
   - year
   - societyId (reference to society)
   - userId (reference to user)
   - createdAt

3. **members**
   - id (auto)
   - name
   - flatNumber
   - contactNumber
   - societyId (reference to society)
   - userId (reference to user)
   - createdAt

4. **transactions**
   - id (auto)
   - date
   - receiptNumber
   - memberName
   - memberId
   - type (debit/credit)
   - paymentMethod (cash/cheque/upi)
   - amount
   - transactionType (income/expense)
   - reason (for expenses)
   - societyId (reference to society)
   - yearId (reference to financial year)
   - userId (reference to user)
   - createdAt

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

Runs the tests in `tests/unit` (dues, interest, bills and reports, bank reconciliation, accounts, TDS, Tally export, budget, sending, member portal) with Node's own test runner. Needs Node 22 or newer; nothing else to install.

### Database Rules Tests

`database.rules.json` is built by `scripts/database-rules.mjs`: change the script, not the JSON. To check the rules:

```bash
npm run test:rules
```

This rebuilds the rules, starts the Realtime Database emulator with a demo project (never your real database) and runs the tests in `tests/rules`. It needs Java 11 or newer. The first run downloads the emulator (34.5 MB) into `~/.cache/firebase/emulators`.

## Project Structure

```
src/
├── app/
│   ├── layout.tsx                          # Root layout with Auth provider
│   ├── page.tsx                            # Root redirect page
│   ├── login/
│   │   └── page.tsx                        # Login page
│   ├── signup/
│   │   └── page.tsx                        # Signup page
│   ├── home/
│   │   └── page.tsx                        # Societies list
│   └── society/
│       └── [id]/
│           ├── page.tsx                    # Financial years
│           └── year/
│               └── [yearId]/
│                   ├── transactions/
│                   │   └── page.tsx        # Income/Expense tracking
│                   └── members/
│                       └── page.tsx        # Members management
├── components/
│   ├── Modal.tsx                           # Reusable modal component
│   └── ProtectedRoute.tsx                  # Protected route wrapper
├── context/
│   └── AuthContext.tsx                     # Authentication context
└── lib/
    └── firebase.ts                         # Firebase configuration
```

## How to Use

### 1. Accounts are by invitation

Nobody can sign up on their own. The app has one **super admin**, the account whose Firebase uid is in `src/lib/superAdmin.json`. Only the super admin adds societies and invites people:

- **Members → Edit member**: save the person's e-mail and their **Post** (Chairman, Secretary, Treasurer, Committee member, or Member). Chairman, Secretary and Treasurer can keep the books; committee members can see them; members see only their own flat's account (Member portal).
- **Invite** (on the member, or on the Member portal page) creates the account and Firebase e-mails a link to set the password. People without a flat (the auditor) are added under **People with access** on the society page.
- Signed in, the super admin sees their societies. Everyone else goes straight into the society they help run, or to their own flat's account.
- **Forgot password?** on the sign-in page e-mails a link to set a new one.

One-time setup in the [Firebase console](https://console.firebase.google.com) (after the app with this change is deployed):

1. **Realtime Database → Rules**: publish `database.rules.json` (they name the super admin too).
2. **Authentication → Templates → Password reset**: this e-mail is the invitation too. Suggested subject: `Set your password for %APP_NAME%`; message: `Hello, follow this link to set your password for your %EMAIL% account on %APP_NAME%: %LINK% If you weren't expecting this e-mail, you can ignore it.`
3. **Authentication → Settings → Authorized domains**: add the app's address, so the e-mail's Continue button leads back to it.

Firebase's free plan sends up to 150 of these e-mails a day.

To hand the super admin to another account, put its uid (Firebase console → Authentication → Users) in `src/lib/superAdmin.json`, run `node scripts/database-rules.mjs`, deploy, and publish the rules again.

### 2. Create a Society

- The super admin clicks "Add society"
- Fill in society details: name, address, owner name, and contact number

### 3. Add Financial Year

- Click on a society card to see its financial years
- Click **Add financial year** and choose the year: the list runs from the current financial year back to 1990-1991, and years already added can't be chosen again
- When the year before it is in the app, the new year is filled in from it: cash and each bank account, share capital, funds, assets after depreciation, unpaid bills, what each member owed or had paid ahead, and the depreciation rates. Charges to members, the budget and adjustments are each year's own and aren't copied
- The copy is made once. If the older year is corrected afterwards, the newer one says so and **Bring forward** in **Last year's figures** copies the figures again

### 4. Manage Finances

- Click on a financial year. Its tabs are in the order they're used: **Summary**, **Money in & out**, **Bills**, **Member dues**, **Cash & bank**, **Reports**, **Year-end & setup**
- **Add Income**: Click "+ Add Income", enter date, receipt number, member name, transaction type, payment method, and amount. For a member with an e-mail, tick **E-mail the receipt**: once saved, your e-mail app opens with the receipt filled in; press Send.
- **Add Expense**: Click "+ Add Expense", enter date, reason (from dropdown), payment method, and amount
- View real-time balance calculations

### 5. Manage Members

- Members belong to the society, the same list for every financial year: open the society and click **Members**
- Click "+ Add Member" to add a new member
- Enter the flat number and name; wing, contact number and e-mail are optional

### 6. Reports as Word files

- **Reports → All reports** lists every report, grouped by when it's needed (every month, committee meetings, year-end and audit)
- **Word file** opens the report and downloads it as a .docx (Microsoft Word, Google Docs, WPS Office); each report page also has Word and Excel buttons with the same figures
- **Sample Word file** shows what the reports look like with made-up figures; the same sample is in `docs/sample-reports/`

### 7. Year-end Reports

- **Year-end & setup → Final accounts** has the Receipt & Payment A/c, the Income & Expenditure A/c and the Balance Sheet, set out with two sides like the auditor's
- **Print all** makes one document of them, with the trial balance, the ledger of every account, and the bank and cash books month by month (choose "Save as PDF" in the print window to keep it as a file)
- **Assets & depreciation** lists what the society owns and uses for years, on the written-down value method. Every asset's rate and amount can be changed, the one figure older balance sheets give for all assets included; an amount typed by hand is for that year only, and a rate stays from that year on. Land is kept at cost. Money is never listed there: members' dues, deposits, shares, bank balances and funds don't wear out. A new asset is chosen from usual names (Battery, Borewell pump, Lift inverter machine, Cupboard …) or given a name of its own, here or in the last-year balance sheet form, with its depreciation in % a year beside it. The rate proposed is the one the society already uses for such a thing, else the usual one; the auditor's rate can always be typed
- **Last year's members' dues received this year** are entered in **Add income** under "Previous Year Member Dues" (or, for a member who owed something on the first day, under the usual head: the oldest dues are cleared first). The Income & Expenditure account shows them with the money received from members, adds this year's dues and takes last year's off again, so that the total is what members were charged for the year: they were last year's income already. The balance sheet's "Members' dues" is last year's figure, less what was received, plus this year's dues. This works for dues entered member by member and for dues that last year's balance sheet has as one amount; what comes in above them is income of the year
- **F.D. interest**: what the bank pays into the bank account or in cash is a receipt under "F.D. Interest Received". Interest that stayed in the deposit when it was renewed is "F.D. Interest on Renewal", in **Add income** or with **Renew** in the F.D. register: it is income and is added to the fixed deposits, but isn't in the cash or bank book or in Receipt & Payment, since no money came in. It is saved as an adjustment; the old deposit is closed in the register and the new one added
- **Fixed deposits by receipt**: the balance sheet lists each deposit under "Investments (fixed deposits)" with its receipt number and its two dates, last year's amount beside this year's. Last year's are entered in **Last year's figures → Change the figures → Add an F.D. receipt**, a new one with its payment in **Add expense** under "Fixed Deposit"; both go into the F.D. register (`societies/{id}/fds`), where **Renew** gives a deposit its new number and dates and **Closed** ends it. What the register doesn't explain is printed as "Other deposits and interest added", and the page says what is left to list. When the register comes to more than the books, their one figure is printed
- **Members' dues by kind** (maintenance, building repair fund, shed …): each kind has its own line under "Members' dues", last year's figure beside this year's, and one total. This year's kinds are the charges; last year's are chosen from a list or given any name of your own, either as one amount each (**Last year's figures → Change the figures → Add members' dues**) or member by member, with a column for each kind (**Enter the list → Add another kind of dues**; kept as `memberDues/{memberId}/openingParts`). Kinds are matched by name, so "Maintenance" and "Maintenance dues" are one line. Money received for last year's dues says which kind it is for when there are several. **Bring forward** carries the kinds into the next year, and **Print all**, Word and Excel have the list "Members' dues by kind". Where it isn't known what last year's dues were for, the dues stay one amount with its workings
- **Last year's figures** holds everything a year takes from the one before it: last year's balance sheet (which is this year's opening balances, cash and bank included), its income and expenditure, and what each member owed. Type them once from the printed accounts, or press **Bring forward** when last year is kept in the app. The Income & Expenditure A/c is typed in its two printed lines (as per last balance sheet, add or less the current year); if the two sides then differ, the gap is shown as "Difference in opening balances" until it is put right. Left empty, it is worked out. Every heading of the form has its own **Add** button for a line the printed balance sheet has and the form doesn't; the line then stands under that heading in the balance sheet, this year and the next. Share capital, funds and other balance-sheet items are on the same tab
- **Last year's own expense names** ("Festival exp") are offered in **Add expense** above the usual heads, from the typed figures or from last year's own books. A payment under such a name prints on the same line as last year's figure. Provisions aren't offered there: they are paid under the expense they were for
- **Provisions for the year** (audit and accounting fee, education fund, sinking fund, a bill not yet paid): **Adjustments → Add provisions**, also linked under the Income & Expenditure account. One form lists last year's provisions with their figures beside a box for this year's. Each is booked on the last day of the year as expenditure, on the same line as last year's, and touches neither cash nor bank. A fee or bill then stands under "Outstanding liabilities & provision" until its payment is entered the year after; a sinking fund contribution is added to the fund. The form says when the year already has an amount for the same thing, so that nothing counts twice. The amounts are for the committee and the auditor to decide
- **Bad and doubtful debts** (money owed to the society, mostly members' dues, that may never come) are a line of the same form. The amount is expenditure of the year, printed just before depreciation as in Form N, and is kept in the "Bad and doubtful debts reserve" among the funds; the members' dues stay in full, and nothing goes through cash or bank, so it isn't in **Add expense**. The form shows what members owe and what the reserve holds already: only what is needed above that is added. A debt that isn't a member's is given up in **Add adjustment → Other**, against the reserve and "Bad debts written off"
- **Writing off a member's dues**: open the member in **Member dues → Each member's account** and press **Write off dues**. Rule 49 and the model bye-laws allow it only once the general body has agreed and the auditor has certified that the money can't be recovered (and the Registrar has approved, unless the society was classed A or B at its last audit and its reserve for bad debts covers the amount), so the form asks for the meeting's date and the certificate. The amount is taken out of the "Bad and doubtful debts reserve" as far as it goes (the form asks for a provision first when that is short); the rest is this year's expenditure, "Bad debts written off", or comes out of the Reserve Fund. No cash or bank entry and no receipt is made. The member's ledger shows it from that day, interest on it stops, and the arrears lists, final accounts, reports, Tally export and next year's opening dues all follow. **Undo** on its row in the ledger takes it back while the year is open. It is kept with the member's dues, `memberDues/{memberId}/writeOffs`, and needs no new database rule
- **Unpaid bills and provisions of last year** ("Outstanding liabilities & provision") stay in the balance sheet, each under its name, until they are paid. **Last year's figures** lists them with what was paid and what is left. A payment entered under the same expense head (or under the item's own name) clears last year's amount first and isn't this year's expense; only what is paid above it is. An amount that needn't be paid any more is taken out with **Not payable**, which books it as this year's income "Liabilities written back". Years locked before this keep the figures they were audited with
- **Income & expense heads** says where each head goes: income or expenditure, a fund, or the balance sheet

## Key Features Explained

### Authentication

- Accounts are made by invitation only (see "Accounts are by invitation" above); there is no sign-up
- Secure login with Firebase Authentication; the database rules give an account nobody invited nothing
- Protected routes that redirect unauthorized users to login

### Society Management

- Create new societies with details (name, address, owner, contact)
- View all created societies in a card layout
- Click on a society to view financial reports

### Financial Management

- Create multiple financial year reports for each society
- Add income transactions with member tracking
- Add expense transactions with categorized reasons
- Real-time balance calculations
- Dual-panel view showing income and expenditure

### Member Management

- Add society members with contact information
- View all members for a society
- Link members to income transactions

## Expense Categories

The following expense categories are available by default:

- Sweeper
- Security Guard
- Maintenance
- Utilities
- Repairs
- Insurance
- Administrative
- Other

To add more categories, edit the expense reason dropdown in the transactions page.

## Customization

### Add New Expense Reasons

Edit `/src/app/society/[id]/year/[yearId]/transactions/page.tsx` and add options to the expense reason dropdown.

### Modify Tailwind Styling

Update `src/app/globals.css` or add inline Tailwind classes to components.

## Troubleshooting

1. **Firebase connection issues**
   - Verify all environment variables are correctly set
   - Check Firebase rules allow authenticated users to read/write
   - Ensure Firestore database is in production mode

2. **Build errors**
   - Delete `node_modules` and `.next` folder
   - Run `npm install` again

3. **Authentication issues**
   - Ensure Firebase Authentication is enabled
   - Check that Email/Password provider is enabled

## Deployment

### Deploy to Vercel (Recommended)

1. Push code to GitHub
2. Connect repository to Vercel
3. Add environment variables in Vercel dashboard
4. Deploy

## Security Best Practices

- Never commit `.env.local` to version control
- Use Firebase security rules to protect data
- Implement proper authentication and authorization

## Future Enhancements

- [ ] PDF report generation
- [ ] Email notifications
- [ ] Data export to Excel
- [ ] Advanced analytics and charts
- [ ] User role management

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
