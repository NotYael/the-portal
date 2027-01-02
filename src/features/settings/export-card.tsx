"use client";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { accountsCsv, expensesCsv, movesCsv } from "@/lib/csv";
import type { ExpenseBook } from "@/lib/data/expense-book";
import { useAmountsHidden } from "@/lib/use-amounts-hidden";

/** Your data as CSV files, built in the browser from what's already loaded. */
export function ExportCard({ book, balances }: { book: ExpenseBook; balances: Record<string, number> }) {
  const hidden = useAmountsHidden();
  const files = [
    { name: "expenses.csv", label: "Expenses", build: () => expensesCsv(book) },
    { name: "money-moves.csv", label: "Deposits and transfers", build: () => movesCsv(book) },
    { name: "accounts.csv", label: "Accounts", build: () => accountsCsv(book, balances) },
  ];
  const download = (name: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: `the-portal-${name}` });
    document.body.append(link);
    link.click();
    link.remove();
    // Some browsers cancel the download if the URL goes away in the same tick.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return (
    <Card aria-labelledby="export-title" gap="gap-3">
      <h2 id="export-title" className="m-0 font-display text-xl font-bold">
        Your data
      </h2>
      <p className="m-0 text-sm text-muted">
        {hidden
          ? "Show amounts to download your data: the files have every amount in them."
          : "Download everything as CSV files that open in Excel or Google Sheets."}
      </p>
      <div className="flex flex-wrap gap-2">
        {files.map((f) => (
          <Button key={f.name} disabled={hidden} onClick={() => download(f.name, f.build())}>
            {f.label} (.csv)
          </Button>
        ))}
      </div>
    </Card>
  );
}
