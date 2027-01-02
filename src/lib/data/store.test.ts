import { describe, expect, it } from "vitest";
import { seedPortal } from "./seed";
import { upgrade, type StoredState } from "./store";

const TODAY = "2027-01-15";

/** A copy without some keys, as an older version saved it. */
function without<T extends object>(value: T, ...keys: string[]): Record<string, unknown> {
  const copy = { ...value } as Record<string, unknown>;
  for (const key of keys) delete copy[key];
  return copy;
}

/** What a v3 browser had saved: payment methods, no accounts, moves or rules. */
function v3(): StoredState {
  const seed = seedPortal(TODAY);
  return {
    ...without(seed, "accounts", "moves", "recurring"),
    version: 3,
    expenses: seed.expenses.map((e) => ({ ...without(e, "account_id"), payment_method: e.account_id.replace("acc-", "") })),
    settings: { ...without(seed.settings, "default_account_id"), default_payment_method: "cash" },
  } as unknown as StoredState;
}

describe("upgrade", () => {
  it("takes v3 data to v5 and keeps every expense and its payment method", () => {
    const stored = v3();
    const state = upgrade(stored, TODAY);
    expect(state.version).toBe(5);
    expect(state.expenses).toHaveLength(stored.expenses.length);
    expect(state.expenses[0]).not.toHaveProperty("payment_method");
    expect(new Set(state.expenses.map((e) => e.account_id))).toEqual(new Set(["acc-gcash", "acc-card", "acc-cash", "acc-bank"]));
    expect(state.settings.default_account_id).toBe("acc-cash");
    expect(state.accounts.map((a) => a.id)).toEqual(["acc-gcash", "acc-card", "acc-cash", "acc-bank"]);
    expect(state.accounts.every((a) => a.allow_negative === false)).toBe(true);
    expect(state.recurring).toEqual([]);
  });

  it("keeps v4 accounts and moves, adding what v5 needs", () => {
    const seed = seedPortal(TODAY);
    const v4 = { ...without(seed, "recurring"), version: 4, accounts: seed.accounts.map((a) => without(a, "allow_negative")) } as unknown as StoredState;
    const state = upgrade(v4, TODAY);
    expect(state.version).toBe(5);
    expect(state.moves).toEqual(seed.moves);
    expect(state.accounts).toEqual(seed.accounts);
    expect(state.recurring).toEqual([]);
  });
});
