/**
 * The letter that asks a bank to certify what it holds for the society on
 * the last day of the year. An auditor wants a certificate for every account
 * and deposit, not only the passbook. One letter goes to each bank and lists
 * everything the society has there, with the balance its own books expect
 * (cheques still on their way are allowed for), so that the bank only ticks
 * or corrects it.
 */
import type { FixedDeposit } from "@/lib/accounts";
import type { BankAccount } from "@/lib/banks";
import { formatDate } from "@/lib/dateFormat";
import { plainWords } from "@/lib/format";
import type { Paper, PaperLine } from "@/lib/paper";
import type { SocietyProfile } from "@/lib/society";
import type { ExcelCell } from "@/lib/tableExcel";

export interface BankLetterInput {
  society: SocietyProfile;
  /** The day the balances are asked for. */
  asOf: number;
  /** The date of the letter. */
  written: number;
  /** Every account that was used, with the balance the bank should show. */
  accounts: Array<BankAccount & { balance: number }>;
  /** The deposits held on the day. */
  deposits: FixedDeposit[];
}

/** "Sample Bank" and "Sample Bank, Main Road branch" are one bank, "First Sample Bank" is another. */
const sameBank = (a: string, b: string) => {
  const [x, y] = [plainWords(a), plainWords(b)];
  return !!x && !!y && (`${x} `.startsWith(`${y} `) || `${y} `.startsWith(`${x} `));
};

/** What the society has, bank by bank. A society with one unnamed account names its bank in its details. */
function byBank({ society, accounts, deposits }: BankLetterInput) {
  const banks: Array<{ name: string; accounts: BankLetterInput["accounts"]; deposits: FixedDeposit[] }> = [];
  const of = (name: string) => {
    let bank = banks.find((b) => sameBank(b.name, name) || (!plainWords(b.name) && !plainWords(name)));
    if (!bank) banks.push((bank = { name, accounts: [], deposits: [] }));
    return bank;
  };
  accounts.forEach((a) => {
    const unnamed = a.name === "Bank";
    of(unnamed ? society.bankName : a.name).accounts.push(unnamed ? { ...a, number: a.number || society.bankAccountNumber } : a);
  });
  deposits.forEach((d) => of(d.bank || "").deposits.push(d));
  return banks;
}

export function bankLetters(input: BankLetterInput): Paper[] {
  const { society, asOf, written } = input;
  const day = formatDate(asOf);
  return byBank(input).map(({ name, accounts, deposits }): Paper => {
    const rows: ExcelCell[][] = [
      ...accounts.map((a): ExcelCell[] => ["Account", a.number || "", "", a.balance, ""]),
      ...deposits.map((d): ExcelCell[] => ["Fixed deposit", d.number || "", `${formatDate(d.startDate)} to ${formatDate(d.maturityDate)}, ${d.rate}%`, d.principal, ""]),
    ];
    const lines: PaperLine[] = [
      { kind: "text", text: `To\nThe Branch Manager\n${name || "_".repeat(30)}` },
      { kind: "text", bold: true, text: `Subject: Certificate of balances as on ${day}` },
      { kind: "text", text: "Dear Sir or Madam," },
      {
        kind: "text",
        text: `The accounts of our society for the year ended ${day} are being audited. Our books show the following with your bank on that day. Please fill in the last column, add any account, deposit or loan of the society that is missing here, and give us the certificate on your letterhead with the bank's seal.`,
      },
      {
        kind: "table",
        table: {
          sheet: "Balances",
          title: [],
          columns: [
            { header: "What it is", width: 16 },
            { header: "Account or receipt no.", width: 20 },
            { header: "Deposit from – to, rate", width: 28 },
            { header: "As we expect it (₹)", width: 17, money: true },
            { header: "As per the bank (₹)", width: 19 },
          ],
          rows,
          ...(deposits.length ? { notes: ["For a deposit: the amount it was made for."] } : {}),
        },
      },
      {
        kind: "text",
        text: `Please also state the interest credited in the year${deposits.length ? ", the interest on the deposits up to that day whether paid or not," : ""} and the tax deducted from it.`,
      },
      { kind: "text", text: "Kindly send it within ten days. Thank you." },
      { kind: "sign", places: [{ above: ["Yours faithfully,", `For ${society.name || "the society"}`], name: "Secretary", below: [] }, "Treasurer"] },
    ];
    return { society, title: "Letter to the bank", subtitle: `Date: ${formatDate(written)}`, lines };
  });
}
