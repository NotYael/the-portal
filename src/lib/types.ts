/**
 * Row shapes mirror the Supabase tables in docs/PORTAL_SPEC.md so the mock
 * store can be swapped for real queries without touching the UI.
 * Dates are ISO strings: `spent_on` is "YYYY-MM-DD" in Asia/Manila.
 */

export type ISODate = string;
/** "YYYY-MM" */
export type MonthKey = string;

/** A wallet, bank or card: what "Paid with" lists, and where money tracking keeps a balance. */
export interface Account {
  id: string;
  name: string;
  color: string;
  /** The balance at the start of `balance_since`; may be negative (a credit card). */
  initial_balance: number;
  balance_since: ISODate;
  sort_order: number;
  archived: boolean;
  /** A credit card may go below zero without a warning. */
  allow_negative: boolean;
}

/**
 * Money into an account (`from_account_id` null: a deposit), out of one
 * (`to_account_id` null: e.g. a balance correction) or between two.
 */
export interface MoneyMove {
  id: string;
  from_account_id: string | null;
  to_account_id: string | null;
  amount: number;
  moved_on: ISODate;
  note: string;
  created_at: string;
}

export type NewMoneyMove = Pick<MoneyMove, "from_account_id" | "to_account_id" | "amount" | "moved_on" | "note">;

/** A deposit or transfer that repeats every month on `day_of_month` (29–31 = the month's last day when shorter). */
export interface RecurringMove {
  id: string;
  from_account_id: string | null;
  to_account_id: string | null;
  amount: number;
  day_of_month: number;
  note: string;
  /** The next date it posts; the database sets it. */
  next_on: ISODate;
  active: boolean;
  created_at: string;
}

export type NewRecurringMove = Pick<RecurringMove, "from_account_id" | "to_account_id" | "amount" | "day_of_month" | "note">;

export type CategorySlug =
  | "food"
  | "transport"
  | "living"
  | "gifts"
  | "shopping"
  | "subs"
  | "leisure"
  | "other";

export interface Category {
  id: string;
  slug: CategorySlug;
  label: string;
  color: string;
  is_fixed: boolean;
  /** null = no limit */
  monthly_budget: number | null;
  sort_order: number;
  archived: boolean;
}

export type ExpenseSource = "manual" | "ai";

export interface Expense {
  id: string;
  category_id: string;
  amount: number;
  spent_on: ISODate;
  description: string;
  account_id: string;
  source: ExpenseSource;
  created_at: string;
  updated_at: string;
}

export type NewExpense = Pick<
  Expense,
  "category_id" | "amount" | "spent_on" | "description" | "account_id" | "source"
>;

export type AlertThreshold = 80 | 90 | 100;
export type CycleStartDay = 1 | 15 | 30;

export interface ExpenseSettings {
  monthly_budget: number;
  /** null = the first unarchived account */
  default_account_id: string | null;
  alert_threshold_pct: AlertThreshold;
  cycle_start_day: CycleStartDay;
  ai_insights_enabled: boolean;
  include_in_digest: boolean;
  rollover_enabled: boolean;
}

export interface BudgetHistoryRow {
  /** First day of the month the budget takes effect, "YYYY-MM-01". */
  effective_month: ISODate;
  monthly_budget: number;
  /** Missing key = no limit for that category. */
  category_budgets: Partial<Record<CategorySlug, number>>;
}

// ---------- Phase 5 modules ----------

export type GoalStatus = "on_track" | "behind" | "done";
export type MilestoneState = "done" | "current" | "todo";

export interface GoalMilestone {
  quarter: 1 | 2 | 3 | 4;
  label: string;
  state: MilestoneState;
}

/** A row of goal_subgoals: one checklist item under a goal. */
export interface GoalSubgoal {
  id: string;
  title: string;
  done: boolean;
  done_at: string | null;
}

export interface Goal {
  id: string;
  year: number;
  area: string;
  title: string;
  /** With sub-goals, done ÷ total (see lib/goal-progress.ts); without, set by hand. */
  progress_pct: number;
  status: GoalStatus;
  next_step: string;
  milestones: GoalMilestone[];
  /** In display order. */
  subgoals: GoalSubgoal[];
}

export type WorkMode = "remote" | "hybrid" | "onsite";
export type JobStatus = "new" | "saved" | "applied" | "interviewing" | "dismissed";

/** A row of job_matches. The job-agent bot (separate repo) inserts them; the Portal only changes `status`. */
export interface JobMatch {
  id: string;
  /** Job board it came from, e.g. "himalayas". */
  source: string;
  title: string;
  company: string;
  location: string;
  /** Country the company is based in, as judged by the agent; null when unclear. */
  hq: string | null;
  url: string;
  salary: string | null;
  job_type: string | null;
  work_mode: WorkMode | null;
  match_pct: number;
  reason: string;
  posted_at: string | null;
  found_at: string;
  status: JobStatus;
}

/** A row of agent_runs: the bot logs one at the end of every run. */
export interface AgentRun {
  id: string;
  ran_at: string;
  triggered_by: "schedule" | "manual";
  status: "success" | "failed";
  fetched: number;
  candidates: number;
  matched: number;
  /** Why a failed run failed; on a successful run, a warning (e.g. jobs Gemini couldn't score). */
  error: string | null;
}

export type JournalTag = "win" | "target" | "lesson" | "note";

export interface JournalEntry {
  id: string;
  entry_date: ISODate;
  prompt: string;
  body: string;
  tag: JournalTag;
  goal_id: string | null;
  created_at: string;
}

export type RepeatUnit = "day" | "week" | "month";

/** A row of reminders. Repeating ones never get `done_at`: marking them done moves `due_on` forward. */
export interface Reminder {
  id: string;
  title: string;
  notes: string;
  due_on: ISODate;
  /** Both null for a one-off. */
  repeat_every: number | null;
  repeat_unit: RepeatUnit | null;
  done_at: string | null;
  created_at: string;
  updated_at: string;
}

export type NewReminder = Pick<Reminder, "title" | "notes" | "due_on" | "repeat_every" | "repeat_unit">;

export const COUNTDOWN_MONTHS = [1, 3, 6] as const;
export type CountdownMonths = (typeof COUNTDOWN_MONTHS)[number];

/** A row of countdowns. Insert-only: once started it can't be changed or stopped. */
export interface Countdown {
  id: string;
  title: string;
  months: CountdownMonths;
  /** Timestamps, set by the database when it starts. */
  started_at: string;
  ends_at: string;
}
