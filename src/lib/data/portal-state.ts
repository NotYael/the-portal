import type {
  Account,
  AgentRun,
  BudgetHistoryRow,
  Category,
  Expense,
  ExpenseSettings,
  Goal,
  ISODate,
  JobMatch,
  JournalEntry,
  MoneyMove,
  RecurringMove,
} from "../types";

/** Everything the mock store holds. Each key maps to a future Supabase table. */
export interface PortalState {
  /** 2: job matches and agent runs have the database's columns. 3: goals have sub-goals. 4: accounts and money moves. 5: recurring moves, allow_negative. */
  version: 5;
  seededOn: ISODate;
  profile: { name: string; email: string; money_tracking?: boolean };
  accounts: Account[];
  moves: MoneyMove[];
  recurring: RecurringMove[];
  expenses: Expense[];
  categories: Category[];
  settings: ExpenseSettings;
  budgetHistory: BudgetHistoryRow[];
  goals: Goal[];
  jobs: JobMatch[];
  agentRuns: AgentRun[];
  journal: JournalEntry[];
}
