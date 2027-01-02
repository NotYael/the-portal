import { describe, expect, it } from "vitest";
import { accountBalances, accountByName, activeAccounts, defaultAccountId, totalBalance } from "./money";
import { DEFAULT_SETTINGS } from "./data/defaults";
import type { Account, Expense, MoneyMove } from "./types";

const account = (id: string, initial_balance = 0, balance_since = "2027-01-01", extra: Partial<Account> = {}): Account => ({
  id,
  name: id.toUpperCase(),
  color: "#2F5BFF",
  initial_balance,
  balance_since,
  sort_order: 0,
  archived: false,
  ...extra,
});

const spend = (account_id: string, amount: number, spent_on: string): Expense => ({
  id: `${account_id}-${spent_on}-${amount}`,
  category_id: "cat-food",
  amount,
  spent_on,
  description: "x",
  account_id,
  source: "manual",
  created_at: "",
  updated_at: "",
});

const move = (from: string | null, to: string, amount: number, moved_on: string): MoneyMove => ({
  id: `${from}-${to}-${moved_on}-${amount}`,
  from_account_id: from,
  to_account_id: to,
  amount,
  moved_on,
  note: "",
  created_at: "",
});

describe("accountBalances", () => {
  it("adds a deposit to the opening balance (BDO 10k + 5k = 15k)", () => {
    expect(accountBalances([account("bdo", 10_000)], [], [move(null, "bdo", 5_000, "2027-01-15")])).toEqual({ bdo: 15_000 });
  });

  it("subtracts expenses and moves transfers between accounts", () => {
    const accounts = [account("bdo", 10_000), account("cash", 500)];
    const moves = [move("bdo", "cash", 2_000, "2027-01-03")];
    const expenses = [spend("cash", 250.5, "2027-01-04"), spend("bdo", 1_000, "2027-01-05")];
    expect(accountBalances(accounts, expenses, moves)).toEqual({ bdo: 7_000, cash: 2_249.5 });
  });

  it("ignores rows from before the balance date, counting the date itself", () => {
    const accounts = [account("gcash", 1_000, "2027-01-10")];
    const expenses = [spend("gcash", 300, "2027-01-09"), spend("gcash", 100, "2027-01-10")];
    const moves = [move(null, "gcash", 5_000, "2026-12-31")];
    expect(accountBalances(accounts, expenses, moves)).toEqual({ gcash: 900 });
  });

  it("checks each side of a transfer against its own balance date", () => {
    const accounts = [account("bdo", 0, "2027-01-01"), account("cash", 0, "2027-01-20")];
    expect(accountBalances(accounts, [], [move("bdo", "cash", 1_000, "2027-01-05")])).toEqual({ bdo: -1_000, cash: 0 });
  });

  it("rounds away float drift and allows negative balances", () => {
    const expenses = [spend("card", 0.1, "2027-01-02"), spend("card", 0.2, "2027-01-02")];
    expect(accountBalances([account("card")], expenses, [])).toEqual({ card: -0.3 });
  });
});

describe("totalBalance", () => {
  it("leaves archived accounts out", () => {
    const accounts = [account("a"), account("b", 0, "2027-01-01", { archived: true })];
    expect(totalBalance(accounts, { a: 100, b: 50 })).toBe(100);
  });
});

describe("account helpers", () => {
  const accounts = [
    account("z", 0, "2027-01-01", { name: "Zed", sort_order: 2 }),
    account("a", 0, "2027-01-01", { name: "Alpha", sort_order: 1 }),
    account("old", 0, "2027-01-01", { name: "Old", sort_order: 0, archived: true }),
  ];

  it("orders active accounts by sort order", () => {
    expect(activeAccounts(accounts).map((a) => a.id)).toEqual(["a", "z"]);
  });

  it("falls back to the first active account when the default is archived or unset", () => {
    expect(defaultAccountId({ ...DEFAULT_SETTINGS, default_account_id: "z" }, accounts)).toBe("z");
    expect(defaultAccountId({ ...DEFAULT_SETTINGS, default_account_id: "old" }, accounts)).toBe("a");
    expect(defaultAccountId({ ...DEFAULT_SETTINGS, default_account_id: null }, [])).toBe("");
  });

  it("finds an active account by name in any case", () => {
    expect(accountByName(accounts, " alpha ")?.id).toBe("a");
    expect(accountByName(accounts, "old")).toBeUndefined();
    expect(accountByName(accounts, null)).toBeUndefined();
  });
});
