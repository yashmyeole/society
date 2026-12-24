/**
 * A sample Word report with made-up figures, so people can see what the
 * reports look like before their own data is in. Every name and amount here
 * is invented.
 */
import type { ExcelTable } from "@/lib/tableExcel";

const SOCIETY = "Green Park Co-op. Housing Society (SAMPLE)";
const YEAR = "Financial year 2025-2026 – made-up figures";

export function sampleReportTables(): ExcelTable[] {
  return [
    {
      sheet: "Receipts & payments",
      title: [SOCIETY, "Receipts and payments account", YEAR],
      columns: [
        { header: "Receipts", width: 30 },
        { header: "Amount (₹)", money: true },
        { header: "Payments", width: 30 },
        { header: "Amount (₹)", money: true },
      ],
      rows: [
        ["Opening balance – cash", 4500, "Electricity (common areas)", 38400],
        ["Opening balance – bank", 186250, "Water charges", 52800],
        ["Maintenance from members", 432000, "Security staff salary", 144000],
        ["Sinking fund", 36000, "Housekeeping", 72000],
        ["Interest on late payment", 1250, "Lift maintenance", 28800],
        ["Bank interest", 6840, "Repairs", 21500],
        ["", null, "Closing balance – cash", 3200],
        ["", null, "Closing balance – bank", 306140],
      ],
      footer: [["Total", 666840, "Total", 666840]],
    },
    {
      sheet: "Members' dues",
      title: [SOCIETY, "Members' dues – charged and paid", YEAR],
      columns: [
        { header: "Flat", width: 10 },
        { header: "Member", width: 26 },
        { header: "Opening (₹) (- = advance)", money: true, width: 14 },
        { header: "Charged (₹)", money: true, width: 13 },
        { header: "Paid (₹)", money: true, width: 13 },
        { header: "Closing (₹)", money: true, width: 13 },
        { header: "Due / advance", width: 10 },
      ],
      rows: [
        ["A - 101", "Asha Kulkarni", 0, 36000, 36000, 0, "Nil"],
        ["A - 102", "Ravi Menon", 3000, 36000, 33000, 6000, "Due"],
        ["A - 201", "Sunita Rao", -1500, 36000, 36000, 1500, "Advance"],
        ["A - 202", "Imran Shaikh", 0, 36000, 27000, 9000, "Due"],
        ["B - 101", "Meera Joshi", 0, 36000, 39000, 3000, "Advance"],
      ],
      footer: [
        ["", "Total", 1500, 180000, 171000, null, ""],
        ["", "Still to be received (dues)", null, null, null, 15000, "Due"],
        ["", "Paid in advance", null, null, null, 4500, "Advance"],
      ],
    },
    {
      sheet: "A - 102",
      title: [SOCIETY, "Member's account – Ravi Menon (A - 102)", YEAR],
      columns: [
        { header: "Date", width: 11 },
        { header: "Receipt no.", width: 10 },
        { header: "Details", width: 33 },
        { header: "Charged (₹)", money: true, width: 13 },
        { header: "Paid (₹)", money: true, width: 13 },
        { header: "Balance (₹)", money: true, width: 13 },
        { header: "Status", width: 13 },
      ],
      rows: [
        ["", "", "Opening balance brought forward", null, null, 3000, "Due"],
        ["01/04/2025", "", "Maintenance Apr–Jun 2025", 9000, null, 12000, "Due"],
        ["12/04/2025", "101", "Received by UPI", null, 9000, 3000, "Paid up to May 2025"],
        ["01/07/2025", "", "Maintenance Jul–Sep 2025", 9000, null, 12000, "Due"],
        ["18/07/2025", "134", "Received by cheque 004512", null, 12000, 0, "Nil"],
        ["01/10/2025", "", "Maintenance Oct–Dec 2025", 9000, null, 9000, "Due"],
        ["05/11/2025", "162", "Received in cash", null, 6000, 3000, "Paid up to Nov 2025"],
        ["01/01/2026", "", "Maintenance Jan–Mar 2026", 9000, null, 12000, "Due"],
        ["20/02/2026", "188", "Received by UPI", null, 6000, 6000, "Due"],
      ],
      footer: [["", "", "Total for the year / closing balance", 36000, 33000, 6000, "Due"]],
    },
    {
      sheet: "Cash & bank",
      title: [SOCIETY, "Cash and bank summary – all months", YEAR],
      columns: [
        { header: "", width: 18 },
        { header: "Opening (₹)", money: true },
        { header: "Received (₹)", money: true },
        { header: "Paid (₹)", money: true },
        { header: "Closing (₹)", money: true },
      ],
      rows: [
        ["Bank", 186250, 452340, 332450, 306140],
        ["Cash", 4500, 23750, 25050, 3200],
      ],
      footer: [["Total", 190750, 476090, 357500, 309340]],
      notes: ["This is a sample. Your own reports use the entries you record."],
    },
  ];
}
