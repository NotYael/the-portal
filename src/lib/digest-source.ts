/**
 * Reads what the weekly digest needs straight from the database, for the
 * cron (no signed-in user). The client bypasses row-level security, so every
 * query filters by user_id. Row shapes match the browser hooks (data/columns.ts).
 */
import {
  ACCOUNT_COLUMNS,
  CATEGORY_COLUMNS,
  EXPENSE_COLUMNS,
  GOAL_COLUMNS,
  HISTORY_COLUMNS,
  JOB_COLUMNS,
  JOURNAL_COLUMNS,
  MOVE_COLUMNS,
  REMINDER_COLUMNS,
  SETTINGS_COLUMNS,
  toGoal,
  type GoalRow,
} from "./data/columns";
import { fetchAllPages } from "./data/fetch-all";
import { addDays, startOfWeek } from "./dates";
import type { DigestSource } from "./digest-cron";
import type { DigestKind } from "./digest-kinds";
import type { SupabaseAdmin } from "./supabase/admin";
import type {
  Account,
  BudgetHistoryRow,
  Category,
  Expense,
  ExpenseSettings,
  ISODate,
  JobMatch,
  JournalEntry,
  MoneyMove,
  Reminder,
} from "./types";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export async function loadDigestSource(
  supabase: SupabaseAdmin,
  userId: string,
  today: ISODate,
  kind: DigestKind,
  now = Date.now(),
): Promise<DigestSource | null> {
  // Recurring deposits that came due go in first, as when the person opens the page.
  const posted = await supabase.rpc("post_due_recurring_moves", { p_user: userId });
  // Not fatal: the digest still goes out, and the page posts them on its next load.
  if (posted.error) console.error("post_due_recurring_moves failed", userId, posted.error.message);
  // Every expense, not just this month's: rollover budgets look back at earlier months.
  const [expenses, categories, settings, history, goals, journal, jobs, reminders, profile, lastSent, accounts, moves] = await Promise.all([
    fetchAllPages((from, to) =>
      supabase.from("expenses").select(EXPENSE_COLUMNS).eq("user_id", userId).order("spent_on").order("id").range(from, to),
    ),
    supabase.from("categories").select(CATEGORY_COLUMNS).eq("user_id", userId).order("sort_order"),
    supabase.from("expense_settings").select(SETTINGS_COLUMNS).eq("user_id", userId).maybeSingle(),
    supabase.from("budget_history").select(HISTORY_COLUMNS).eq("user_id", userId).order("effective_month"),
    supabase.from("goals").select(GOAL_COLUMNS).eq("user_id", userId).order("year").order("sort_order").order("created_at"),
    // Only this week's wins and targets go in the digest; a week of margin is plenty.
    supabase
      .from("journal_entries")
      .select(JOURNAL_COLUMNS)
      .eq("user_id", userId)
      .gte("entry_date", addDays(startOfWeek(today), -7))
      .order("entry_date")
      .order("id"),
    // Every page: a jobs-only user who never dismisses passes 1,000 matches within months.
    fetchAllPages((from, to) =>
      supabase
        .from("job_matches")
        .select(JOB_COLUMNS)
        .eq("user_id", userId)
        .neq("status", "dismissed")
        .order("match_pct", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    supabase.from("reminders").select(REMINDER_COLUMNS).eq("user_id", userId).order("due_on"),
    supabase.from("profiles").select("display_name, journal_ai_summary_enabled, money_tracking").eq("user_id", userId).maybeSingle(),
    // The previous digest that went out (this week's own claim has no sent_at yet). Its created_at is
    // the database's clock, like found_at, and it's stamped before that run loaded its jobs, so a job
    // saved mid-send shows up next week instead of never.
    supabase
      .from("digest_runs")
      .select("created_at")
      .eq("user_id", userId)
      .eq("is_test", false)
      .not("sent_at", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("accounts").select(ACCOUNT_COLUMNS).eq("user_id", userId).order("sort_order").order("created_at"),
    fetchAllPages((from, to) =>
      supabase.from("money_moves").select(MOVE_COLUMNS).eq("user_id", userId).order("moved_on").order("id").range(from, to),
    ),
  ]);
  const failed = [categories, settings, history, goals, journal, reminders, profile, lastSent, accounts].some((r) => r.error);
  if (!expenses || !jobs || !moves || failed || !settings.data) return null;

  // The columns' check constraints guarantee the narrower types.
  return {
    kind,
    // No digest yet: the last seven days.
    jobsSince: lastSent.data?.created_at ?? new Date(now - WEEK_MS).toISOString(),
    state: {
      version: 5,
      seededOn: today,
      profile: { name: profile.data?.display_name ?? "", email: "", money_tracking: profile.data?.money_tracking ?? false },
      accounts: accounts.data as Account[],
      moves: moves as MoneyMove[],
      recurring: [],
      expenses: expenses as Expense[],
      categories: categories.data as Category[],
      settings: settings.data as ExpenseSettings,
      budgetHistory: history.data as BudgetHistoryRow[],
      goals: (goals.data as unknown as GoalRow[]).map(toGoal),
      jobs: jobs as JobMatch[],
      agentRuns: [],
      journal: journal.data as JournalEntry[],
    },
    reminders: reminders.data as Reminder[],
    journalAiSummary: profile.data?.journal_ai_summary_enabled ?? false,
  };
}
