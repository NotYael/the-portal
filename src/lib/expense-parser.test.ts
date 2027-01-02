import { describe, expect, it } from "vitest";
import { parseExpensesWithRules } from "./expense-parser";

const TODAY = "2026-10-24";

describe("parseExpensesWithRules", () => {
  it("splits the mockup example into three categorized expenses", () => {
    const { items, source } = parseExpensesWithRules("grab to ATC 186, coffee 140, gift for mama 1,500", TODAY);
    expect(source).toBe("rules");
    expect(items).toEqual([
      { description: "Grab to ATC", amount: 186, category_slug: "transport", spent_on: TODAY, paid_with: null },
      { description: "Coffee", amount: 140, category_slug: "food", spent_on: TODAY, paid_with: null },
      { description: "Gift for mama", amount: 1500, category_slug: "gifts", spent_on: TODAY, paid_with: null },
    ]);
  });

  it("understands 1.5k, Taglish dates and stated payment methods", () => {
    const { items } = parseExpensesWithRules("groceries sa Puregold 1.5k via GCash and pamasahe kahapon 60", TODAY, ["GCash", "Cash"]);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ amount: 1500, category_slug: "food", paid_with: "GCash", spent_on: TODAY });
    expect(items[0].description).toBe("Groceries sa Puregold");
    expect(items[1]).toMatchObject({ amount: 60, category_slug: "transport", spent_on: "2026-10-23" });
  });

  it("matches the user's own account names, longest first and as whole words", () => {
    const accounts = ["Card", "BPI Card", "BDO"];
    const { items } = parseExpensesWithRules("shoes 2k using bpi card, rent 6500 sa bdo, taxi 300 cardless", TODAY, accounts);
    expect(items.map((i) => [i.description, i.paid_with])).toEqual([
      ["Shoes", "BPI Card"],
      ["Rent", "BDO"],
      ["Taxi cardless", null],
    ]);
  });

  it("still understands the old payment words for the starter accounts", () => {
    const starter = ["GCash", "Card", "Cash", "Bank"];
    const { items } = parseExpensesWithRules("rent 6500 via BDO, load 100 g-cash, shoes 2k credit card, tuition 9000 bank transfer", TODAY, starter);
    expect(items.map((i) => [i.description, i.paid_with])).toEqual([
      ["Rent", "Bank"],
      ["Load", "GCash"],
      ["Shoes", "Card"],
      ["Tuition", "Bank"],
    ]);
  });

  it("prefers an account with the exact name over an old alias", () => {
    const { items } = parseExpensesWithRules("rent 6500 via bdo, cashback 50", TODAY, ["Bank", "BDO", "Cash"]);
    expect(items.map((i) => i.paid_with)).toEqual(["BDO", null]);
  });

  it("only matches a very short account name after via/sa/using", () => {
    const { items } = parseExpensesWithRules("bought a coffee 120, taxi 200 via A", TODAY, ["A"]);
    expect(items.map((i) => [i.description, i.paid_with])).toEqual([
      ["Bought a coffee", null],
      ["Taxi", "A"],
    ]);
  });

  it("skips chunks without an amount and defaults to other", () => {
    const { items } = parseExpensesWithRules("something nice, haircut 300", TODAY);
    expect(items).toEqual([
      { description: "Haircut", amount: 300, category_slug: "other", spent_on: TODAY, paid_with: null },
    ]);
  });

  it("returns nothing for text without numbers", () => {
    expect(parseExpensesWithRules("coffee with friends", TODAY).items).toEqual([]);
  });
});
