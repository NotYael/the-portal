import { describe, expect, it } from "vitest";
import {
  accountBalances,
  accountByName,
  activeAccounts,
  balanceAtMonthEnds,
  balanceCorrection,
  balanceMonths,
  defaultAccountId,
  dueRecurringMoves,
  firstRecurrence,
  monthCashFlow,
  nextRecurrence,
  reorderAccounts,
  totalBalance,
  untrackedNote,
} from "./money";
import { DEFAULT_SETTINGS } from "./data/defaults";
import type { Account, Expense, MoneyMove, RecurringMove } from "./types";

const account = (id: string, initial_balance = 0, balance_since = "2027-01-01", extra: Partial<Account> = {}): Account => ({
  id,
  name: id.toUpperCase(),
  color: "#2F5BFF",
  initial_balance,
  balance_since,
  sort_order: 0,
  archived: false,
  allow_negative: false,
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

describe("monthCashFlow", () => {
  const accounts = [account("bdo", 10_000, "2027-01-05"), account("cash", 0, "2027-01-01")];
  const expenses = [spend("bdo", 500, "2027-01-03"), spend("bdo", 200, "2027-01-06"), spend("cash", 100, "2027-02-01")];
  const moves = [
    move(null, "bdo", 5_000, "2027-01-10"),
    move("bdo", "cash", 1_000, "2027-01-11"),
    move("cash", null, 50, "2027-01-12"),
    move("bdo", "cash", 300, "2027-01-02"),
  ];

  it("adds deposits, counts spending and nets every change, tracked rows only", () => {
    // The Jan 2 transfer only counts on Cash's side (BDO starts Jan 5); the Jan 3 expense not at all.
    expect(monthCashFlow(accounts, expenses, moves, "2027-01")).toEqual({ added: 5_000, spent: 200, net: 5_000 - 200 - 50 + 300 });
    expect(monthCashFlow(accounts, expenses, moves, "2027-02")).toEqual({ added: 0, spent: 100, net: -100 });
  });

  it("leaves archived accounts out, like the total", () => {
    const archived = accounts.map((a) => (a.id === "cash" ? { ...a, archived: true } : a));
    expect(monthCashFlow(archived, expenses, moves, "2027-01")).toEqual({ added: 5_000, spent: 200, net: 5_000 - 200 - 1_000 });
  });
});

describe("untrackedNote", () => {
  const accounts = [account("bdo", 0, "2027-01-05", { name: "BDO" })];

  it("explains an expense dated before the balance starts", () => {
    expect(untrackedNote(accounts, "bdo", "2027-01-04")).toContain("before BDO’s balance starts");
    expect(untrackedNote(accounts, "bdo", "2027-01-05")).toBeNull();
    expect(untrackedNote(accounts, "bdo", "")).toBeNull();
    expect(untrackedNote(accounts, "nope", "2027-01-01")).toBeNull();
  });
});

describe("recurrence dates", () => {
  it("matches the database's math for month ends, leap years and December", () => {
    // The same cases checked against private.next_recurrence / first_recurrence on the database.
    expect(nextRecurrence("2027-01-31", 31)).toBe("2027-02-28");
    expect(nextRecurrence("2027-02-28", 31)).toBe("2027-03-31");
    expect(nextRecurrence("2027-12-15", 15)).toBe("2028-01-15");
    expect(nextRecurrence("2028-01-30", 30)).toBe("2028-02-29");
    expect(firstRecurrence("2027-01-02", 15)).toBe("2027-01-15");
    expect(firstRecurrence("2027-01-20", 15)).toBe("2027-02-15");
    expect(firstRecurrence("2027-02-10", 30)).toBe("2027-02-28");
    expect(firstRecurrence("2027-01-15", 15)).toBe("2027-01-15");
  });
});

describe("dueRecurringMoves", () => {
  const rule = (next_on: string, extra: Partial<RecurringMove> = {}): RecurringMove => ({
    id: "r",
    from_account_id: null,
    to_account_id: "bdo",
    amount: 20_000,
    day_of_month: 15,
    note: "Salary",
    next_on,
    active: true,
    created_at: "",
    ...extra,
  });

  it("posts every missed occurrence and moves next_on past today", () => {
    const { moves, rules } = dueRecurringMoves([rule("2026-11-15")], "2027-01-20");
    expect(moves.map((m) => m.moved_on)).toEqual(["2026-11-15", "2026-12-15", "2027-01-15"]);
    expect(rules[0].next_on).toBe("2027-02-15");
  });

  it("leaves paused and future rules alone", () => {
    const { moves, rules } = dueRecurringMoves([rule("2027-01-15", { active: false }), rule("2027-02-15")], "2027-01-20");
    expect(moves).toEqual([]);
    expect(rules.map((r) => r.next_on)).toEqual(["2027-01-15", "2027-02-15"]);
  });

  it("stops at 24 posts and then skips to the next date", () => {
    const { moves, rules } = dueRecurringMoves([rule("2020-01-15")], "2027-01-20");
    expect(moves).toHaveLength(24);
    expect(rules[0].next_on).toBe("2027-02-15");
  });
});

describe("balance over time", () => {
  const accounts = [account("bdo", 10_000, "2026-11-10"), account("cash", 500, "2027-01-01")];
  const expenses = [spend("bdo", 1_000, "2026-11-20"), spend("bdo", 300, "2026-11-01"), spend("cash", 100, "2027-01-02")];
  const moves = [move(null, "bdo", 5_000, "2026-12-15"), move("bdo", "cash", 2_000, "2026-12-20")];

  it("adds each account from its balance date, with what happened by each month end", () => {
    // Dec 20's transfer only counts on BDO's side: Cash starts in January.
    expect(balanceAtMonthEnds(accounts, expenses, moves, ["2026-10", "2026-11", "2026-12", "2027-01"])).toEqual([
      { key: "2026-10", total: 0 },
      { key: "2026-11", total: 9_000 },
      { key: "2026-12", total: 12_000 },
      { key: "2027-01", total: 12_400 },
    ]);
  });

  it("covers up to six months, from the first balance date", () => {
    expect(balanceMonths(accounts, "2027-01")).toEqual(["2026-11", "2026-12", "2027-01"]);
    expect(balanceMonths(accounts, "2027-09")).toEqual(["2027-04", "2027-05", "2027-06", "2027-07", "2027-08", "2027-09"]);
    expect(balanceMonths(accounts, "2026-09")).toEqual([]);
    expect(balanceMonths([], "2027-01")).toEqual([]);
  });
});
