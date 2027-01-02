import { describe, expect, it } from "vitest";
import { defaultAccounts } from "@/lib/data/defaults";
import { validateAccount, validateMove, type AccountDraft, type MoveDraft } from "./money-drafts";

const TODAY = "2027-01-15";
const accounts = defaultAccounts("2027-01-01"); // GCash, Card, Cash, Bank

describe("validateAccount", () => {
  const draft: AccountDraft = { name: "  BDO  savings ", color: "#2f5bff", initial_balance: "10k", balance_since: "2027-01-02" };

  it("tidies the name and color and reads 10k as 10,000", () => {
    expect(validateAccount(draft, accounts, TODAY).value).toEqual({
      name: "BDO savings",
      color: "#2F5BFF",
      initial_balance: 10_000,
      balance_since: "2027-01-02",
    });
  });

  it("allows negative and empty balances", () => {
    expect(validateAccount({ ...draft, initial_balance: "-2,500.50" }, accounts, TODAY).value?.initial_balance).toBe(-2500.5);
    expect(validateAccount({ ...draft, initial_balance: "" }, accounts, TODAY).value?.initial_balance).toBe(0);
  });

  it("refuses a duplicate name in any case, bad numbers and future dates", () => {
    const { errors } = validateAccount({ ...draft, name: "gcash", initial_balance: "ten", balance_since: "2027-02-01" }, accounts, TODAY);
    expect(Object.keys(errors).sort()).toEqual(["balance_since", "initial_balance", "name"]);
  });
});

describe("validateMove", () => {
  const draft: MoveDraft = { from: "", to: "acc-bank", amount: "5,000", moved_on: "2027-01-10", note: " Salary " };

  it("makes a deposit with no from account", () => {
    expect(validateMove(draft, false, accounts, TODAY).value).toEqual({
      from_account_id: null,
      to_account_id: "acc-bank",
      amount: 5000,
      moved_on: "2027-01-10",
      note: "Salary",
    });
  });

  it("ignores a stale from account on a deposit", () => {
    expect(validateMove({ ...draft, from: "acc-bank" }, false, accounts, TODAY).value?.from_account_id).toBeNull();
  });

  it("needs two different accounts for a transfer", () => {
    expect(validateMove({ ...draft, from: "acc-bank" }, true, accounts, TODAY).errors.to).toBe("Pick a different account.");
    expect(validateMove(draft, true, accounts, TODAY).errors.from).toBe("Pick an account.");
    expect(validateMove({ ...draft, from: "acc-cash" }, true, accounts, TODAY).value?.from_account_id).toBe("acc-cash");
  });

  it("refuses dates before an account's balance starts, and archived accounts", () => {
    const later = accounts.map((a) => (a.id === "acc-cash" ? { ...a, balance_since: "2027-01-12" } : a));
    expect(validateMove({ ...draft, from: "acc-cash" }, true, later, TODAY).errors.moved_on).toContain("Cash’s balance starts then");
    const archived = accounts.map((a) => (a.id === "acc-bank" ? { ...a, archived: true } : a));
    expect(validateMove(draft, false, archived, TODAY).errors.to).toBe("Pick an account.");
  });
});
