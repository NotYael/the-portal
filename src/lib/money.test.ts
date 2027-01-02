import { describe, expect, it } from "vitest";
import {
  accountBalances,
  accountByName,
  activeAccounts,
  balanceCorrection,
  defaultAccountId,
  reorderAccounts,
  totalBalance,
} from "./money";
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

const move = (from: string | null, to: string | null, amount: number, moved_on: string): MoneyMove => ({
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

  it("takes money out with no to account", () => {
    expect(accountBalances([account("gcash", 1_000)], [], [move("gcash", null, 250, "2027-01-03")])).toEqual({ gcash: 750 });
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

describe("balanceCorrection", () => {
  it("adds or takes out the difference, dated today", () => {
    expect(balanceCorrection("bdo", 14_750, 15_000, "2027-01-20")).toEqual({
      from_account_id: null,
      to_account_id: "bdo",
      amount: 250,
      moved_on: "2027-01-20",
      note: "Balance correction",
    });
    expect(balanceCorrection("bdo", 100.1, 0, "2027-01-20")).toMatchObject({ from_account_id: "bdo", to_account_id: null, amount: 100.1 });
  });

  it("does nothing when the balance already matches", () => {
    expect(balanceCorrection("bdo", 0.1 + 0.2, 0.3, "2027-01-20")).toBeNull();
  });

  it("brings the computed balance to the actual one", () => {
    const accounts = [account("bdo", 10_000)];
    const expenses = [spend("bdo", 333.33, "2027-01-02")];
    const fix = balanceCorrection("bdo", accountBalances(accounts, expenses, []).bdo, 9_000, "2027-01-20")!;
    expect(accountBalances(accounts, expenses, [{ ...fix, id: "fix", created_at: "" }]).bdo).toBe(9_000);
  });
});

describe("reorderAccounts", () => {
  const accounts = [
    account("a", 0, "2027-01-01", { sort_order: 1 }),
    account("b", 0, "2027-01-01", { sort_order: 2 }),
    account("old", 0, "2027-01-01", { sort_order: 3, archived: true }),
    account("c", 0, "2027-01-01", { sort_order: 7 }),
  ];

  it("swaps with the neighbour and renumbers only what changed", () => {
    expect(reorderAccounts(accounts, "c", -1)).toEqual([
      { id: "c", sort_order: 2 },
      { id: "b", sort_order: 3 },
    ]);
  });

  it("does nothing past either end or for an archived account", () => {
    expect(reorderAccounts(accounts, "a", -1)).toEqual([]);
    expect(reorderAccounts(accounts, "c", 1)).toEqual([]);
    expect(reorderAccounts(accounts, "old", 1)).toEqual([]);
  });
});
