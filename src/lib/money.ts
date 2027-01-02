/**
 * Accounts and balances (docs/superpowers/specs/2027-01-02-money-tracking-design.md).
 * A balance is the opening balance plus money in minus money out, counting
 * only rows dated on or after the account's balance_since, so adding an
 * account today doesn't subtract last month's spending. Pure, with tests.
 */
import type { Account, Expense, ExpenseSettings, MoneyMove } from "./types";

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
