/**
 * CSV exports of the user's own data (Settings → Your data). UTF-8 with a BOM
 * so Excel shows ₱ and ñ. Text that a spreadsheet would run as a formula
 * (starting with = + - @ or a tab/CR) gets a leading apostrophe.
 */
import type { PortalState } from "./data/portal-state";
import type { Account } from "./types";

type Cell = string | number | boolean | null;

const FORMULA = /^[=+\-@\t\r]/;

function cell(value: Cell): string {
  if (value === null) return "";
  if (typeof value !== "string") return String(value);
  const text = FORMULA.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: string[], rows: Cell[][]): string {
  return "﻿" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

type Book = Pick<PortalState, "expenses" | "categories" | "accounts" | "moves">;

const nameOf = (accounts: readonly Account[], id: string | null) => (id ? (accounts.find((a) => a.id === id)?.name ?? "") : "");

export function expensesCsv(book: Book): string {
  const category = new Map(book.categories.map((c) => [c.id, c.label]));
  const rows = [...book.expenses]
    .sort((a, b) => a.spent_on.localeCompare(b.spent_on) || a.created_at.localeCompare(b.created_at))
    .map((e) => [e.spent_on, e.description, category.get(e.category_id) ?? "", nameOf(book.accounts, e.account_id), e.amount, e.source]);
  return toCsv(["date", "description", "category", "paid_with", "amount", "source"], rows);
}

export function movesCsv(book: Book): string {
  const rows = [...book.moves]
    .sort((a, b) => a.moved_on.localeCompare(b.moved_on) || a.created_at.localeCompare(b.created_at))
    .map((m) => [
      m.moved_on,
      m.from_account_id === null ? "in" : m.to_account_id === null ? "out" : "transfer",
      nameOf(book.accounts, m.from_account_id),
      nameOf(book.accounts, m.to_account_id),
      m.amount,
      m.note,
    ]);
  return toCsv(["date", "kind", "from", "to", "amount", "note"], rows);
}

/** `balances` from lib/money.ts → accountBalances. */
export function accountsCsv(book: Book, balances: Record<string, number>): string {
  const rows = [...book.accounts]
    .sort((a, b) => Number(a.archived) - Number(b.archived) || a.sort_order - b.sort_order)
    .map((a) => [a.name, a.color, a.initial_balance, a.balance_since, balances[a.id] ?? a.initial_balance, a.archived]);
  return toCsv(["name", "color", "starting_balance", "balance_since", "balance", "archived"], rows);
}
