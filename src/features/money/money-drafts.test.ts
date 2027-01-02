import { describe, expect, it } from "vitest";
import { defaultAccounts } from "@/lib/data/defaults";
import { moveKind, ordinal, validateAccount, validateMove, validateRecurring, type AccountDraft, type MoveDraft } from "./money-drafts";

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
    expect(validateMove(draft, "in", accounts, TODAY).value).toEqual({
      from_account_id: null,
      to_account_id: "acc-bank",
      amount: 5000,
      moved_on: "2027-01-10",
      note: "Salary",
    });
  });

  it("ignores a stale from account on a deposit", () => {
    expect(validateMove({ ...draft, from: "acc-bank" }, "in", accounts, TODAY).value?.from_account_id).toBeNull();
  });

  it("needs two different accounts for a transfer", () => {
    expect(validateMove({ ...draft, from: "acc-bank" }, "transfer", accounts, TODAY).errors.to).toBe("Pick a different account.");
    expect(validateMove(draft, "transfer", accounts, TODAY).errors.from).toBe("Pick an account.");
    expect(validateMove({ ...draft, from: "acc-cash" }, "transfer", accounts, TODAY).value?.from_account_id).toBe("acc-cash");
  });

  it("refuses dates before an account's balance starts, and archived accounts", () => {
    const later = accounts.map((a) => (a.id === "acc-cash" ? { ...a, balance_since: "2027-01-12" } : a));
    expect(validateMove({ ...draft, from: "acc-cash" }, "transfer", later, TODAY).errors.moved_on).toContain("Cash’s balance starts then");
    const archived = accounts.map((a) => (a.id === "acc-bank" ? { ...a, archived: true } : a));
    expect(validateMove(draft, "in", archived, TODAY).errors.to).toBe("Pick an account.");
  });

  it("lets an edited move keep its own date after the balance date moves later", () => {
    const later = accounts.map((a) => (a.id === "acc-bank" ? { ...a, balance_since: "2027-01-12" } : a));
    expect(validateMove(draft, "in", later, TODAY).errors.moved_on).toBeDefined();
    expect(validateMove(draft, "in", later, TODAY, [null, "acc-bank"], "2027-01-10").value?.moved_on).toBe("2027-01-10");
  });

  it("still checks a newly picked account when an edit keeps the date", () => {
    // The move was into GCash on Jan 10; moving it to Bank, whose balance starts Jan 12, would drop it from every balance.
    const later = accounts.map((a) => (a.id === "acc-bank" ? { ...a, balance_since: "2027-01-12" } : a));
    expect(validateMove(draft, "in", later, TODAY, [null, "acc-gcash"], "2027-01-10").errors.moved_on).toContain("Bank’s balance starts then");
  });

  it("lets an edited move keep an archived account it already uses", () => {
    const archived = accounts.map((a) => (a.id === "acc-bank" ? { ...a, archived: true } : a));
    expect(validateMove(draft, "in", archived, TODAY, [null, "acc-bank"]).value?.to_account_id).toBe("acc-bank");
  });

  it("takes money out of one account with no to account", () => {
    expect(validateMove({ ...draft, from: "acc-cash" }, "out", accounts, TODAY).value).toMatchObject({
      from_account_id: "acc-cash",
      to_account_id: null,
    });
    expect(validateMove(draft, "out", accounts, TODAY).errors.from).toBe("Pick an account.");
  });

  it("tells the three kinds apart", () => {
    expect([moveKind({ from_account_id: null, to_account_id: "a" }), moveKind({ from_account_id: "a", to_account_id: null }), moveKind({ from_account_id: "a", to_account_id: "b" })]).toEqual(["in", "out", "transfer"]);
  });
});

describe("validateRecurring", () => {
  const draft = { from: "", to: "acc-bank", amount: "20,000", note: " Salary ", day: "15" };

  it("makes a monthly deposit or transfer", () => {
    expect(validateRecurring(draft, "in", accounts, TODAY).value).toEqual({
      from_account_id: null,
      to_account_id: "acc-bank",
      amount: 20_000,
      note: "Salary",
      day_of_month: 15,
    });
    expect(validateRecurring({ ...draft, from: "acc-bank", to: "acc-gcash" }, "transfer", accounts, TODAY).value?.from_account_id).toBe("acc-bank");
  });

  it("ignores the balance date and checks the day", () => {
    const later = accounts.map((a) => ({ ...a, balance_since: "2030-01-01" }));
    expect(validateRecurring(draft, "in", later, TODAY).value).not.toBeNull();
    expect(validateRecurring({ ...draft, day: "32" }, "in", accounts, TODAY).errors.day).toBe("Pick a day from 1 to 31.");
    const archived = accounts.map((a) => (a.id === "acc-bank" ? { ...a, archived: true } : a));
    expect(validateRecurring(draft, "in", archived, TODAY).errors.to).toBe("Pick an account.");
    expect(validateRecurring({ ...draft, day: "1.5" }, "in", accounts, TODAY).errors.day).toBeDefined();
  });
});

describe("ordinal", () => {
  it("names days of the month", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 15, 21, 22, 23, 30, 31].map(ordinal)).toEqual([
      "1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "15th", "21st", "22nd", "23rd", "30th", "31st",
    ]);
  });
});
