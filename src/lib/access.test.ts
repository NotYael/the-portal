import { describe, expect, it } from "vitest";
import { ALL_TOOLS, landingFor, parseTools, toolForPath } from "./access";

describe("toolForPath", () => {
  it("maps pages and their sub-paths to tools", () => {
    expect(toolForPath("/")).toBe("home");
    expect(toolForPath("/expenses")).toBe("expenses");
    expect(toolForPath("/jobs/anything")).toBe("jobs");
  });

  it("doesn't match on a shared prefix or outside the tools", () => {
    expect(toolForPath("/jobsearch")).toBeNull();
    expect(toolForPath("/settings")).toBeNull();
  });
});

describe("landingFor", () => {
  it("is Home when they have it, else their first tool", () => {
    expect(landingFor(ALL_TOOLS)).toBe("/");
    expect(landingFor(["jobs"])).toBe("/jobs");
    expect(landingFor(["reminders", "goals"])).toBe("/goals");
  });
});

describe("parseTools", () => {
  it("keeps known tools in page order and drops the rest", () => {
    expect(parseTools(["jobs", "admin", "home"])).toEqual(["home", "jobs"]);
    expect(parseTools([])).toEqual([]);
  });
});

describe("the database's tool lists", () => {
  // shortcut: reads only the invites migration; when a later one changes the tool list, read that one instead.
  it("match TOOL_PAGES, so a new page can't drift from the check constraints", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const dir = new URL("../../supabase/migrations/", import.meta.url);
    const file = readdirSync(dir).find((f) => f.endsWith("_invites.sql"));
    const sql = readFileSync(new URL(file!, dir), "utf8");
    const lists = [...sql.matchAll(/array\[([^\]]+)\]/g)].map((m) => m[1].split(",").map((t) => t.trim().replace(/'/g, "")));
    expect(lists.length).toBeGreaterThanOrEqual(3);
    for (const list of lists) expect(list).toEqual([...ALL_TOOLS]);
  });
});
