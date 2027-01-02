/**
 * Accounts and balances (docs/superpowers/specs/2027-01-02-money-tracking-design.md).
 * A balance is the opening balance plus money in minus money out, counting
 * only rows dated on or after the account's balance_since, so adding an
 * account today doesn't subtract last month's spending. Pure, with tests.
 */
import type { PortalState } from "./data/portal-state";
import { addDays, addMonths, daysInMonth, lastDayOfMonth, monthKeyOf, monthRange, parseISODate, toISODate } from "./dates";
import { mediumDate } from "./format";
import type { Account, Expense, ExpenseSettings, ISODate, MoneyMove, MonthKey, NewMoneyMove, RecurringMove } from "./types";

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Money into an account, between two, or out of one (e.g. a correction). */
export type MoveKind = "in" | "transfer" | "out";

export const moveKind = (m: Pick<MoneyMove, "from_account_id" | "to_account_id">): MoveKind =>
  m.from_account_id === null ? "in" : m.to_account_id === null ? "out" : "transfer";

/** Unarchived accounts in their display order: what "Paid with" offers. */
export function activeAccounts(accounts: readonly Account[]): Account[] {
  return accounts
    .filter((a) => !a.archived)
    .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name));
}

/** What a "Paid with" picker offers: the active accounts, plus the current one if it's archived. */
export function accountChoices(accounts: readonly Account[], currentId: string | null): Account[] {
  const active = activeAccounts(accounts);
  const current = accounts.find((a) => a.id === currentId && a.archived);
  return current ? [...active, current] : active;
}

/** Each account's balance by id. */
export function accountBalances(
  accounts: readonly Account[],
  expenses: readonly Expense[],
  moves: readonly MoneyMove[],
): Record<string, number> {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const balances: Record<string, number> = Object.fromEntries(accounts.map((a) => [a.id, a.initial_balance]));
  const add = (id: string | null, amount: number, date: string) => {
    const account = id ? byId.get(id) : undefined;
    if (account && date >= account.balance_since) balances[account.id] += amount;
  };
  for (const e of expenses) add(e.account_id, -e.amount, e.spent_on);
  for (const m of moves) {
    add(m.from_account_id, -m.amount, m.moved_on);
    add(m.to_account_id, m.amount, m.moved_on);
  }
  for (const id of Object.keys(balances)) balances[id] = round2(balances[id]);
  return balances;
}

/** The sum of the unarchived accounts' balances. */
export function totalBalance(accounts: readonly Account[], balances: Record<string, number>): number {
  return round2(activeAccounts(accounts).reduce((sum, a) => sum + (balances[a.id] ?? 0), 0));
}

/** The settings' default account if it's still active, else the first active one ("" when there's none). */
export function defaultAccountId(settings: ExpenseSettings, accounts: readonly Account[]): string {
  const active = activeAccounts(accounts);
  return active.find((a) => a.id === settings.default_account_id)?.id ?? active[0]?.id ?? "";
}

/** The active account with this name (any case), e.g. from a quick-add answer. */
export function accountByName(accounts: readonly Account[], name: string | null): Account | undefined {
  const key = name?.trim().toLowerCase();
  return key ? activeAccounts(accounts).find((a) => a.name.toLowerCase() === key) : undefined;
}

export const CORRECTION_NOTE = "Balance correction";

/**
 * The move that brings an account to the balance the user actually has:
 * money in or out of the difference, dated today. null when it already matches.
 */
export function balanceCorrection(accountId: string, current: number, actual: number, today: ISODate): NewMoneyMove | null {
  const diff = round2(actual - current);
  if (diff === 0) return null;
  const sides = diff > 0 ? { from_account_id: null, to_account_id: accountId } : { from_account_id: accountId, to_account_id: null };
  return { ...sides, amount: Math.abs(diff), moved_on: today, note: CORRECTION_NOTE };
}

/**
 * New sort orders after moving an active account one place up (-1) or down
 * (1): the active accounts are renumbered 1..n and only the rows whose number
 * changes are returned. Empty when it can't move.
 */
export function reorderAccounts(accounts: readonly Account[], id: string, step: -1 | 1): { id: string; sort_order: number }[] {
  const order = activeAccounts(accounts);
  const from = order.findIndex((a) => a.id === id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= order.length) return [];
  [order[from], order[to]] = [order[to], order[from]];
  return order.flatMap((a, i) => (a.sort_order === i + 1 ? [] : [{ id: a.id, sort_order: i + 1 }]));
}

/** What the weekly emails show about balances. */
export interface DigestBalances {
  total: number;
  /** `belowZero`: negative and not allowed to be (see Account.allow_negative). */
  accounts: { name: string; balance: number; belowZero: boolean }[];
}

/** Each active account's balance for the digest; null unless the person tracks money. Never sent to Gemini. */
export function digestBalances(state: Pick<PortalState, "profile" | "accounts" | "expenses" | "moves">): DigestBalances | null {
  const active = activeAccounts(state.accounts);
  if (!state.profile.money_tracking || active.length === 0) return null;
  const balances = accountBalances(state.accounts, state.expenses, state.moves);
  return {
    total: totalBalance(state.accounts, balances),
    accounts: active.map((a) => ({ name: a.name, balance: balances[a.id], belowZero: balances[a.id] < 0 && !a.allow_negative })),
  };
}

/**
 * A month's money as the balances see it: money added (deposits), spent
 * (expenses) and the net change of every balance, which also counts money
 * taken out and transfers with one side untracked. Like the total, only
 * active accounts count, and only rows on or after their balance date.
 */
export function monthCashFlow(
  accounts: readonly Account[],
  expenses: readonly Expense[],
  moves: readonly MoneyMove[],
  month: MonthKey,
): { added: number; spent: number; net: number } {
  const since = new Map(activeAccounts(accounts).map((a) => [a.id, a.balance_since]));
  const counts = (id: string | null, date: ISODate) => id !== null && since.has(id) && date >= since.get(id)! && monthKeyOf(date) === month;
  let added = 0;
  let spent = 0;
  let net = 0;
  for (const e of expenses) {
    if (!counts(e.account_id, e.spent_on)) continue;
    spent += e.amount;
    net -= e.amount;
  }
  for (const m of moves) {
    const into = counts(m.to_account_id, m.moved_on);
    const outOf = counts(m.from_account_id, m.moved_on);
    if (into && m.from_account_id === null) added += m.amount;
    if (into) net += m.amount;
    if (outOf) net -= m.amount;
  }
  return { added: round2(added), spent: round2(spent), net: round2(net) };
}

/**
 * Why an expense won't change a balance: it's dated before the account's
 * balance starts. null when it will count (or no account/date yet).
 */
export function untrackedNote(accounts: readonly Account[], accountId: string, date: string): string | null {
  const account = accounts.find((a) => a.id === accountId);
  if (!account || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date >= account.balance_since) return null;
  return `This is before ${account.name}’s balance starts (${mediumDate(account.balance_since)}), so it won’t change that balance.`;
}

// ---------- recurring moves (the same math as the SQL in *_recurring_moves.sql) ----------

/** `day` in that year/month, clamped to its last day (the 31st in February is the 28th or 29th). */
function dayInMonth(year: number, month: number, day: number): ISODate {
  const key = `${year}-${String(month).padStart(2, "0")}`;
  return toISODate(year, month, Math.min(day, daysInMonth(key)));
}

/** The occurrence in the month after `after`'s month. */
export function nextRecurrence(after: ISODate, day: number): ISODate {
  const { year, month } = parseISODate(after);
  return month === 12 ? dayInMonth(year + 1, 1, day) : dayInMonth(year, month + 1, day);
}

/** The first occurrence on or after `date`. */
export function firstRecurrence(date: ISODate, day: number): ISODate {
  const { year, month } = parseISODate(date);
  const here = dayInMonth(year, month, day);
  return here >= date ? here : nextRecurrence(date, day);
}

/**
 * Demo mode's post_due_recurring_moves: the moves every active rule owes up to
 * today (at most 24 per rule), and each rule with next_on moved past today.
 */
export function dueRecurringMoves(rules: readonly RecurringMove[], today: ISODate): { moves: NewMoneyMove[]; rules: RecurringMove[] } {
  const moves: NewMoneyMove[] = [];
  const next = rules.map((r) => {
    if (!r.active || r.next_on > today) return r;
    let due = r.next_on;
    for (let posted = 0; due <= today && posted < 24; posted++) {
      moves.push({ from_account_id: r.from_account_id, to_account_id: r.to_account_id, amount: r.amount, moved_on: due, note: r.note });
      due = nextRecurrence(due, r.day_of_month);
    }
    return { ...r, next_on: due <= today ? firstRecurrence(addDays(today, 1), r.day_of_month) : due };
  });
  return { moves, rules: next };
}

// ---------- balance over time ----------

/**
 * The total at the end of each month, as the Money page would have shown it
 * then: an account counts from its balance date, with what happened up to
 * that month's last day. Active accounts only, like the total.
 */
export function balanceAtMonthEnds(
  accounts: readonly Account[],
  expenses: readonly Expense[],
  moves: readonly MoneyMove[],
  months: readonly MonthKey[],
): { key: MonthKey; total: number }[] {
  const active = activeAccounts(accounts);
  return months.map((key) => {
    const end = lastDayOfMonth(key);
    const open = active.filter((a) => a.balance_since <= end);
    const balances = accountBalances(
      open,
      expenses.filter((e) => e.spent_on <= end),
      moves.filter((m) => m.moved_on <= end),
    );
    return { key, total: totalBalance(open, balances) };
  });
}

/** Up to six months ending at `month`, starting no earlier than the first balance date. */
export function balanceMonths(accounts: readonly Account[], month: MonthKey): MonthKey[] {
  const starts = activeAccounts(accounts).map((a) => monthKeyOf(a.balance_since));
  if (starts.length === 0) return [];
  const first = starts.sort()[0];
  const from = addMonths(month, -5) > first ? addMonths(month, -5) : first;
  return from > month ? [] : monthRange(from, month);
}
