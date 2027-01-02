import { describe, expect, it } from "vitest";
import { accountsCsv, expensesCsv, movesCsv, toCsv } from "./csv";
import { seedPortal } from "./data/seed";

describe("toCsv", () => {
  it("quotes commas, quotes and newlines, and starts with a BOM", () => {
    expect(toCsv(["a", "b"], [["x, y", 'say "hi"'], ["line\nbreak", 12.5]])).toBe('﻿a,b\r\n"x, y","say ""hi"""\r\n"line\nbreak",12.5\r\n');
  });

  it("defuses text a spreadsheet would run as a formula, but not numbers", () => {
    expect(toCsv(["v"], [["=HYPERLINK(1)"], ["-2+3"], ["@sum"], [-500]])).toBe("﻿v\r\n'=HYPERLINK(1)\r\n'-2+3\r\n'@sum\r\n-500\r\n");
  });

  it("writes null as an empty cell and keeps surrounding spaces by quoting", () => {
    expect(toCsv(["v", "w"], [[null, " pad "]])).toBe('﻿v,w\r\n," pad "\r\n');
  });
});

describe("exports", () => {
  const seed = seedPortal("2027-01-15");

  it("has one row per expense with category and account names", () => {
    const lines = expensesCsv(seed).trimEnd().split("\r\n");
    expect(lines[0]).toBe("﻿date,description,category,paid_with,amount,source");
    expect(lines).toHaveLength(seed.expenses.length + 1);
    expect(lines[1]).toMatch(/^2025-03-\d\d,/);
  });

  it("names the kind and both sides of each move", () => {
    expect(movesCsv(seed)).toContain("2027-01-01,in,,Bank,35000,Salary");
    expect(movesCsv(seed)).toContain("2027-01-01,transfer,Bank,GCash,5000,Cash in");
  });

  it("lists every account with its balance", () => {
    expect(accountsCsv(seed, { "acc-bank": 123 })).toContain("Bank,#E0661F,42000,2027-01-01,123,false");
  });
});
