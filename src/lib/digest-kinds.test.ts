import { describe, expect, it } from "vitest";
import { seedPortal } from "./data/seed";
import { buildJobsDigest, buildMoneyDigest, digestKind, JOBS_EMAIL_MAX } from "./digest-kinds";
import { jobsEmail, moneyEmail } from "./email/digest-email";
import { moneyAiData } from "./ai/digest-ai";
import type { JobMatch } from "./types";

// Sunday 22 Nov 2026; its week starts Monday 16 Nov.
const SUNDAY = "2026-11-22";

describe("digestKind", () => {
  it("gives the owner the full digest and invitees the focused ones", () => {
    expect(digestKind(["home", "expenses", "goals", "jobs", "journal", "reminders", "digest"])).toBe("full");
    expect(digestKind(["home", "expenses", "goals", "journal", "reminders"])).toBe("money");
    expect(digestKind(["jobs"])).toBe("jobs");
    expect(digestKind(["goals"])).toBeNull();
  });
});

describe("buildMoneyDigest", () => {
  it("sums this week by category and picks the biggest expenses from this week only", () => {
    const state = seedPortal(SUNDAY);
    const d = buildMoneyDigest(state, SUNDAY);
    const week = state.expenses.filter((e) => e.spent_on >= "2026-11-16" && e.spent_on <= SUNDAY);
    const total = week.reduce((s, e) => s + e.amount, 0);
    expect(d.thisWeek).toBeCloseTo(total, 2);
    expect(d.categories.reduce((s, c) => s + c.amount, 0)).toBeCloseTo(total, 2);
    expect(d.biggest.length).toBe(Math.min(3, week.length));
    expect(d.biggest.map((b) => b.amount)).toEqual([...week].map((e) => e.amount).sort((a, b) => b - a).slice(0, 3));
    expect(d.subject).toMatch(/^Week \d+: ₱/);
    expect(d.note).toContain("this week");
  });
});

const job = (id: string, match: number, found_at: string, extra: Partial<JobMatch> = {}): JobMatch => ({
  id, source: "himalayas", title: `Job ${id}`, company: "Acme", location: "Remote", hq: null, url: `https://jobs.example/${id}`,
  salary: null, job_type: null, work_mode: "remote", match_pct: match, reason: "Fits", posted_at: null, found_at, status: "new", ...extra,
});

describe("buildJobsDigest", () => {
  const since = "2026-11-15T12:00:00+00:00";

  it("lists jobs found after the last digest, best match first, without dismissed ones", () => {
    const d = buildJobsDigest("Sam", [
      job("old", 99, "2026-11-15T11:59:00Z"),
      job("a", 72, "2026-11-20T12:37:00Z"),
      job("b", 88, "2026-11-16T12:37:00Z"),
      job("gone", 95, "2026-11-18T12:37:00Z", { status: "dismissed" }),
    ], since, SUNDAY);
    expect(d.jobs.map((j) => j.title)).toEqual(["Job b", "Job a"]);
    expect(d.total).toBe(2);
    expect(d.subject).toBe("Week 47: 2 new job matches, top 88%");
  });

  it("caps the list and says when nothing new came in", () => {
    const many = Array.from({ length: JOBS_EMAIL_MAX + 5 }, (_, i) => job(String(i), 70, "2026-11-20T12:37:00Z"));
    const d = buildJobsDigest("", many, since, SUNDAY);
    expect(d.jobs).toHaveLength(JOBS_EMAIL_MAX);
    expect(d.total).toBe(JOBS_EMAIL_MAX + 5);
    expect(jobsEmail(d, "https://portal.example").text).toContain("…and 5 more in The Portal.");
    expect(buildJobsDigest("", [], since, SUNDAY).subject).toBe("Week 47: no new job matches");
  });
});

describe("focused emails", () => {
  it("escapes the money email and leaves out empty sections", () => {
    const d = { ...buildMoneyDigest(seedPortal(SUNDAY), SUNDAY), name: "<Sam>", overBudget: [], biggest: [] };
    const { html, text } = moneyEmail(d, "https://portal.example");
    expect(html).toContain("&lt;Sam&gt;");
    expect(html).not.toContain("<Sam>");
    expect(html).toContain("Where it went");
    expect(html).not.toContain("Biggest expenses");
    expect(html).not.toContain("Over budget in");
    expect(text).toContain("Spent this week:");
  });

  it("shows balances only to someone who tracks money, and never sends them to Gemini", () => {
    const seed = seedPortal(SUNDAY);
    expect(buildMoneyDigest(seed, SUNDAY).balances).toBeNull();
    const tracking = buildMoneyDigest({ ...seed, profile: { ...seed.profile, money_tracking: true } }, SUNDAY);
    expect(tracking.balances?.accounts.map((a) => a.name)).toEqual(["GCash", "Card", "Cash", "Bank"]);
    expect(moneyEmail(tracking, "https://portal.example").html).toContain("Balances · ");
    expect(JSON.stringify(moneyAiData(tracking))).not.toMatch(/balance|GCash/i);
  });

  it("links only http(s) job URLs", () => {
    const d = buildJobsDigest("", [job("x", 80, "2026-11-20T00:00:00Z", { url: "javascript:alert(1)", title: "Bad <b>" })], "2026-11-15T00:00:00Z", SUNDAY);
    const { html } = jobsEmail(d, "https://portal.example");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("<strong>Bad &lt;b&gt;</strong>");
  });
});
