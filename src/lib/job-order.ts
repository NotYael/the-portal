/**
 * The Job agent page's two orders: best match first, or newest first grouped
 * by the Manila day the agent found each job (job_matches.found_at). Pure.
 */
import { addDays, todayInManila, weekdayMon0 } from "./dates";
import { shortDate, WEEKDAYS_SHORT } from "./format";
import type { ISODate, JobMatch } from "./types";

export type JobOrder = "match" | "newest";

export const foundDay = (job: Pick<JobMatch, "found_at">): ISODate => todayInManila(new Date(job.found_at));

/** A sorted copy: by match (ties: newest first), or newest first (ties: best match). */
export function sortJobs<T extends Pick<JobMatch, "found_at" | "match_pct">>(jobs: readonly T[], order: JobOrder): T[] {
  const newest = (a: T, b: T) => b.found_at.localeCompare(a.found_at);
  const match = (a: T, b: T) => b.match_pct - a.match_pct;
  return [...jobs].sort(order === "match" ? (a, b) => match(a, b) || newest(a, b) : (a, b) => newest(a, b) || match(a, b));
}

/** Newest-first jobs split by the day they were found: "Today", "Yesterday", then "Wed, Dec 30". */
export function groupByFoundDay<T extends Pick<JobMatch, "found_at" | "match_pct">>(
  jobs: readonly T[],
  today: ISODate,
): { day: ISODate; label: string; jobs: T[] }[] {
  const groups = new Map<ISODate, T[]>();
  for (const job of sortJobs(jobs, "newest")) {
    const day = foundDay(job);
    groups.set(day, [...(groups.get(day) ?? []), job]);
  }
  const label = (day: ISODate) =>
    day === today ? "Today" : day === addDays(today, -1) ? "Yesterday" : `${WEEKDAYS_SHORT[weekdayMon0(day)]}, ${shortDate(day)}`;
  return [...groups].map(([day, list]) => ({ day, label: label(day), jobs: list }));
}
