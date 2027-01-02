import { describe, expect, it } from "vitest";
import { groupByFoundDay, sortJobs } from "./job-order";

// found_at is UTC; Manila is UTC+8, so 2027-01-01T17:00Z is already Jan 2 there.
const job = (id: string, found_at: string, match_pct: number) => ({ id, found_at, match_pct });
const jobs = [
  job("old-best", "2026-12-30T02:00:00Z", 95),
  job("today-low", "2027-01-02T01:00:00Z", 70),
  job("today-late-night", "2027-01-01T17:00:00Z", 88),
  job("yesterday", "2027-01-01T03:00:00Z", 80),
];

describe("sortJobs", () => {
  it("orders by match, or by when it was found", () => {
    expect(sortJobs(jobs, "match").map((j) => j.id)).toEqual(["old-best", "today-late-night", "yesterday", "today-low"]);
    expect(sortJobs(jobs, "newest").map((j) => j.id)).toEqual(["today-low", "today-late-night", "yesterday", "old-best"]);
  });

  it("doesn't change the list it was given", () => {
    const copy = [...jobs];
    sortJobs(jobs, "newest");
    expect(jobs).toEqual(copy);
  });
});

describe("groupByFoundDay", () => {
  it("groups newest first by the Manila day", () => {
    expect(groupByFoundDay(jobs, "2027-01-02").map((g) => [g.label, g.jobs.map((j) => j.id)])).toEqual([
      ["Today", ["today-low", "today-late-night"]],
      ["Yesterday", ["yesterday"]],
      ["Wed, Dec 30", ["old-best"]],
    ]);
  });

  it("is empty for no jobs", () => {
    expect(groupByFoundDay([], "2027-01-02")).toEqual([]);
  });
});
