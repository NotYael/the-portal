/**
 * Accounts and balances (docs/superpowers/specs/2027-01-02-money-tracking-design.md).
 * A balance is the opening balance plus money in minus money out, counting
 * only rows dated on or after the account's balance_since, so adding an
 * account today doesn't subtract last month's spending. Pure, with tests.
 */
import type { PortalState } from "./data/portal-state";
import type { Account, Expense, ExpenseSettings, ISODate, MoneyMove, NewMoneyMove } from "./types";

const round2 = (n: number) => Math.round(n * 100) / 100;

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
  accounts: { name: string; balance: number }[];
}

/** Each active account's balance for the digest; null unless the person tracks money. Never sent to Gemini. */
export function digestBalances(state: Pick<PortalState, "profile" | "accounts" | "expenses" | "moves">): DigestBalances | null {
  const active = activeAccounts(state.accounts);
  if (!state.profile.money_tracking || active.length === 0) return null;
  const balances = accountBalances(state.accounts, state.expenses, state.moves);
  return { total: totalBalance(state.accounts, balances), accounts: active.map((a) => ({ name: a.name, balance: balances[a.id] })) };
}
