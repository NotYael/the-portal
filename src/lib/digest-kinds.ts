/**
 * Which weekly email each person gets, and the two focused ones. The owner
 * (with the `digest` tool) gets the full digest (lib/digest.ts); someone with
 * Expenses gets the money digest; someone with only the job agent gets the
 * list of jobs found since their last digest. The money digest's subject and
 * note here are the template; Gemini rewrites them from totals only
 * (lib/ai/digest-ai.ts → summarizeMoney). The jobs list never goes to Gemini.
 */
import type { Tool } from "./access";
import type { PortalState } from "./data/portal-state";
import { monthKeyOf, parseISODate } from "./dates";
import { rangeLabel } from "./digest";
import { budgetRowForMonth, categoryBudgetUsage, categoryTotals, computeMonthStats, paceSummary, topExpenses } from "./expense-stats";
import { MONTHS_LONG, peso, shortDate } from "./format";
import { digestBalances, type DigestBalances } from "./money";
import { weekSpending } from "./portal-summary";
import type { ISODate, JobMatch } from "./types";

export type DigestKind = "full" | "money" | "jobs";

export function digestKind(tools: readonly Tool[]): DigestKind | null {
  if (tools.includes("digest")) return "full";
  if (tools.includes("expenses")) return "money";
  if (tools.includes("jobs")) return "jobs";
  return null;
}

// ---------- money ----------

export interface MoneyDigest {
  week: number;
  rangeLabel: string;
  name: string;
  thisWeek: number;
  lastWeek: number;
  diff: number;
  /** This week's spend per category, biggest first. */
  categories: { label: string; amount: number }[];
  /** The week's three biggest expenses. */
  biggest: { description: string; category: string; amount: number; date: string }[];
  /** `projected` is where the month ends at this pace (lib/expense-stats.ts → projectedMonthEnd). */
  month: { label: string; spent: number; budget: number; usedPct: number | null; projected: number };
  /** Categories over their budget this month so far. */
  overBudget: { label: string; spent: number; budget: number }[];
  /** With money tracking on: every account's balance (not sent to Gemini). */
  balances: DigestBalances | null;
  note: string;
  subject: string;
}

export function buildMoneyDigest(state: PortalState, today: ISODate): MoneyDigest {
  const spend = weekSpending(state.expenses, today);
  const weekRows = state.expenses.filter((e) => e.spent_on >= spend.monday && e.spent_on <= today);
  const label = new Map(state.categories.map((c) => [c.id, c.label]));
  const month = monthKeyOf(today);
  const stats = computeMonthStats({
    expenses: state.expenses,
    categories: state.categories,
    history: state.budgetHistory,
    rolloverEnabled: state.settings.rollover_enabled,
    month,
    today,
  });
  const overBudget = categoryBudgetUsage(stats.rows, state.categories, budgetRowForMonth(state.budgetHistory, month))
    .filter((c) => c.isOver)
    .map((c) => ({ label: c.category.label, spent: c.spent, budget: c.budget }));
  const change = `${peso(Math.abs(spend.diff))} ${spend.diff <= 0 ? "less" : "more"} than the same days last week`;

  return {
    week: spend.week,
    rangeLabel: rangeLabel(spend.monday, spend.sunday),
    name: state.profile.name,
    thisWeek: spend.thisWeek,
    lastWeek: spend.lastWeek,
    diff: spend.diff,
    categories: categoryTotals(weekRows, state.categories).map((c) => ({ label: c.category.label, amount: c.total })),
    biggest: topExpenses(weekRows, 3).map((e) => ({
      description: e.description,
      category: label.get(e.category_id) ?? "Other",
      amount: e.amount,
      date: shortDate(e.spent_on),
    })),
    month: {
      label: MONTHS_LONG[parseISODate(today).month - 1],
      spent: stats.total,
      budget: stats.budget.total,
      usedPct: stats.usage.ratio === null ? null : Math.round(stats.usage.ratio * 100),
      projected: stats.projected,
    },
    overBudget,
    balances: digestBalances(state),
    note: [
      `You spent ${peso(spend.thisWeek)} this week, ${change}.`,
      paceSummary(stats),
      overBudget.length ? `Over budget so far: ${overBudget.map((c) => c.label).join(", ")}.` : "",
    ]
      .filter(Boolean)
      .join(" "),
    subject: `Week ${spend.week}: ${peso(spend.thisWeek)} spent, ${peso(Math.abs(spend.diff))} ${spend.diff <= 0 ? "under" : "over"} last week`,
  };
}

// ---------- jobs ----------

/** The most jobs one email lists; the rest are a link away. */
export const JOBS_EMAIL_MAX = 40;

export interface JobsDigest {
  week: number;
  rangeLabel: string;
  name: string;
  jobs: { title: string; company: string; location: string; url: string; match: number; reason: string; salary: string | null }[];
  /** How many were found, including any past JOBS_EMAIL_MAX. */
  total: number;
  subject: string;
}

/**
 * Jobs found after `since` (when their last digest went out), best match
 * first, dismissed ones left out. A timestamp rather than this Monday, because
 * the bot's Sunday run lands after the 8 PM digest and would never be listed.
 */
export function buildJobsDigest(name: string, jobs: readonly JobMatch[], since: string, today: ISODate): JobsDigest {
  const fresh = jobs
    .filter((j) => Date.parse(j.found_at) > Date.parse(since) && j.status !== "dismissed")
    .sort((a, b) => b.match_pct - a.match_pct || b.found_at.localeCompare(a.found_at));
  const { week, monday, sunday } = weekSpending([], today);
  const n = fresh.length;
  return {
    week,
    rangeLabel: rangeLabel(monday, sunday),
    name,
    jobs: fresh.slice(0, JOBS_EMAIL_MAX).map((j) => ({
      title: j.title,
      company: j.company,
      location: j.location,
      url: j.url,
      match: j.match_pct,
      reason: j.reason,
      salary: j.salary,
    })),
    total: n,
    subject: n ? `Week ${week}: ${n} new job match${n === 1 ? "" : "es"}, top ${fresh[0].match_pct}%` : `Week ${week}: no new job matches`,
  };
}
