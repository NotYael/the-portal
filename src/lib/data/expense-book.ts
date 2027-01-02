"use client";

/**
 * Expenses, categories, settings, budget history, accounts and money moves
 * (lib/money.ts computes the balances). With Supabase configured
 * they're the signed-in user's rows; in demo mode they come from the mock store.
 *
 * Saves wait for the database and only then update the page, so a failed
 * save leaves the form open with what the user typed.
 */
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { todayInManila } from "../dates";
import { supabaseBrowser } from "../supabase/client";
import { supabaseConfigured } from "../supabase/config";
import type {
  Account,
  BudgetHistoryRow,
  Category,
  CategorySlug,
  Expense,
  ExpenseSettings,
  MoneyMove,
  NewExpense,
  NewMoneyMove,
  NewRecurringMove,
  RecurringMove,
} from "../types";
import {
  addAccount as addMockAccount,
  addExpenses as addMockExpenses,
  addMove as addMockMove,
  addRecurring as addMockRecurring,
  deleteRecurring as deleteMockRecurring,
  postDueRecurring as postMockRecurring,
  setRecurringActive as setMockRecurringActive,
  deleteMove as deleteMockMove,
  updateAccount as updateMockAccount,
  updateMove as updateMockMove,
  deleteExpense as deleteMockExpense,
  saveExpenseSettings as saveMockSettings,
  updateExpense as updateMockExpense,
  usePortalData,
  withSavedSettings,
} from "./store";
import { ACCOUNT_COLUMNS, CATEGORY_COLUMNS, EXPENSE_COLUMNS, HISTORY_COLUMNS, MOVE_COLUMNS, RECURRING_COLUMNS, SETTINGS_COLUMNS } from "./columns";
import { fetchAllPages } from "./fetch-all";

export interface ExpenseBook {
  expenses: Expense[];
  categories: Category[];
  settings: ExpenseSettings;
  budgetHistory: BudgetHistoryRow[];
  accounts: Account[];
  moves: MoneyMove[];
  recurring: RecurringMove[];
}

export interface ExpenseBookState {
  /** null until the first load finishes (show a skeleton). */
  book: ExpenseBook | null;
  error: string | null;
}

// ---------- Supabase ----------

let state: ExpenseBookState = { book: null, error: null };
let loading = false;
const listeners = new Set<() => void>();
const SERVER_STATE: ExpenseBookState = { book: null, error: null };

function emit(next: ExpenseBookState) {
  state = next;
  for (const listener of listeners) listener();
}

function patchBook(recipe: (book: ExpenseBook) => ExpenseBook) {
  if (state.book) emit({ ...state, book: recipe(state.book) });
}

async function loadExpenses(): Promise<Expense[] | null> {
  const supabase = supabaseBrowser();
  const rows = await fetchAllPages((from, to) =>
    supabase.from("expenses").select(EXPENSE_COLUMNS).order("spent_on").order("id").range(from, to),
  );
  // The columns' check constraints guarantee the narrower types.
  return rows as Expense[] | null;
}

function loadRecurring() {
  return supabaseBrowser().from("recurring_moves").select(RECURRING_COLUMNS).order("created_at");
}

/** Posts rules that came due and brings the moves and every rule's next date up to date. */
async function postAndRefresh() {
  const { data: posted } = await supabaseBrowser().rpc("post_due_recurring_moves");
  const [moves, recurring] = await Promise.all([posted ? loadMoves() : Promise.resolve(null), loadRecurring()]);
  patchBook((b) => ({ ...b, moves: moves ?? b.moves, recurring: recurring.data ?? b.recurring }));
}

async function loadMoves(): Promise<MoneyMove[] | null> {
  const supabase = supabaseBrowser();
  return fetchAllPages((from, to) =>
    supabase.from("money_moves").select(MOVE_COLUMNS).order("moved_on").order("id").range(from, to),
  );
}

async function load() {
  if (loading) return;
  loading = true;
  try {
    const supabase = supabaseBrowser();
    // Recurring deposits that came due post alongside the reads; if any did,
    // the moves and rules are read again below. A failure only delays them.
    const posting = supabase.rpc("post_due_recurring_moves");
    // RLS scopes every query to the signed-in user.
    const [expenses, categories, settings, history, accounts, firstMoves, firstRecurring, posted] = await Promise.all([
      loadExpenses(),
      supabase.from("categories").select(CATEGORY_COLUMNS).order("sort_order"),
      supabase.from("expense_settings").select(SETTINGS_COLUMNS).maybeSingle(),
      supabase.from("budget_history").select(HISTORY_COLUMNS).order("effective_month"),
      supabase.from("accounts").select(ACCOUNT_COLUMNS).order("sort_order").order("created_at"),
      loadMoves(),
      loadRecurring(),
      posting,
    ]);
    const [moves, recurring] = posted.data ? await Promise.all([loadMoves(), loadRecurring()]) : [firstMoves, firstRecurring];
    if (!expenses || categories.error || settings.error || !settings.data || history.error || accounts.error || !moves || recurring.error) {
      emit({ book: state.book, error: "Couldn’t load your expenses. Refresh to try again." });
      return;
    }
    emit({
      book: {
        expenses,
        categories: categories.data as Category[],
        settings: settings.data as ExpenseSettings,
        budgetHistory: history.data as BudgetHistoryRow[],
        accounts: accounts.data,
        moves,
        recurring: recurring.data,
      },
      error: null,
    });
  } finally {
    loading = false;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function useSupabaseExpenseBook(): ExpenseBookState {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => SERVER_STATE);
  // Show what's cached right away and refresh it on every visit.
  useEffect(() => {
    void load();
  }, []);
  return snapshot;
}

// ---------- demo mode ----------

function useMockExpenseBook(): ExpenseBookState {
  const data = usePortalData();
  // Like the database function, post recurring moves that came due.
  useEffect(() => postMockRecurring(), []);
  return useMemo(
    () => ({
      book: data
        ? {
            expenses: data.expenses,
            categories: data.categories,
            settings: data.settings,
            budgetHistory: data.budgetHistory,
            accounts: data.accounts,
            moves: data.moves,
            recurring: data.recurring,
          }
        : null,
      error: null,
    }),
    [data],
  );
}

// ---------- public API ----------

/** `supabaseConfigured` is fixed at build time, so each build always calls the same hook. */
export const useExpenseBook: () => ExpenseBookState = supabaseConfigured ? useSupabaseExpenseBook : useMockExpenseBook;

/** Saves new expenses; false if saving failed. */
export async function addExpenses(rows: NewExpense[]): Promise<boolean> {
  if (!supabaseConfigured) {
    addMockExpenses(rows);
    return true;
  }
  const { data, error } = await supabaseBrowser().from("expenses").insert(rows).select(EXPENSE_COLUMNS);
  if (error) return false;
  patchBook((b) => ({ ...b, expenses: [...b.expenses, ...(data as Expense[])] }));
  return true;
}

/** Saves changes to one expense; false if saving failed. */
export async function updateExpense(id: string, patch: Partial<NewExpense>): Promise<boolean> {
  if (!supabaseConfigured) {
    updateMockExpense(id, patch);
    return true;
  }
  const { data, error } = await supabaseBrowser().from("expenses").update(patch).eq("id", id).select(EXPENSE_COLUMNS).single();
  if (error) return false;
  patchBook((b) => ({ ...b, expenses: b.expenses.map((e) => (e.id === id ? (data as Expense) : e)) }));
  return true;
}

/** Deletes one expense; false if deleting failed. */
export async function deleteExpense(id: string): Promise<boolean> {
  if (!supabaseConfigured) {
    deleteMockExpense(id);
    return true;
  }
  const { error } = await supabaseBrowser().from("expenses").delete().eq("id", id);
  if (error) return false;
  patchBook((b) => ({ ...b, expenses: b.expenses.filter((e) => e.id !== id) }));
  return true;
}

/**
 * Saves the settings form: settings, each category's current budget and this
 * month's budget_history row, in one transaction (save_expense_settings).
 * False if saving failed.
 */
export async function saveExpenseSettings(
  settings: ExpenseSettings,
  categoryBudgets: Partial<Record<CategorySlug, number>>,
): Promise<boolean> {
  if (!supabaseConfigured) {
    saveMockSettings(settings, categoryBudgets);
    return true;
  }
  const { error } = await supabaseBrowser().rpc("save_expense_settings", {
    p_monthly_budget: settings.monthly_budget,
    // null clears it; the composite FK keeps it one of the user's own accounts.
    p_default_account_id: settings.default_account_id as string,
    p_alert_threshold_pct: settings.alert_threshold_pct,
    p_cycle_start_day: settings.cycle_start_day,
    p_ai_insights_enabled: settings.ai_insights_enabled,
    p_include_in_digest: settings.include_in_digest,
    p_rollover_enabled: settings.rollover_enabled,
    p_category_budgets: categoryBudgets,
  });
  if (error) return false;
  patchBook((b) => withSavedSettings(b, settings, categoryBudgets, todayInManila()));
  return true;
}

/** Adds an account (the database sets the id); the new account, or null if saving failed. */
export async function addAccount(account: Omit<Account, "id">): Promise<Account | null> {
  if (!supabaseConfigured) return addMockAccount(account);
  const { data, error } = await supabaseBrowser().from("accounts").insert(account).select(ACCOUNT_COLUMNS).single();
  if (error) return null;
  patchBook((b) => ({ ...b, accounts: [...b.accounts, data] }));
  return data;
}

/** Saves changes to one account (rename, color, balance, archive); false if saving failed. */
export async function updateAccount(id: string, patch: Partial<Omit<Account, "id">>): Promise<boolean> {
  if (!supabaseConfigured) {
    updateMockAccount(id, patch);
    return true;
  }
  const { data, error } = await supabaseBrowser().from("accounts").update(patch).eq("id", id).select(ACCOUNT_COLUMNS).single();
  if (error) return false;
  patchBook((b) => ({ ...b, accounts: b.accounts.map((a) => (a.id === id ? data : a)) }));
  // Archiving pauses the account's monthly rules in the database.
  if (patch.archived) {
    const { data: recurring } = await loadRecurring();
    if (recurring) patchBook((b) => ({ ...b, recurring }));
  }
  return true;
}

/** Logs a deposit or transfer; false if saving failed. */
export async function addMove(move: NewMoneyMove): Promise<boolean> {
  if (!supabaseConfigured) {
    addMockMove(move);
    return true;
  }
  const { data, error } = await supabaseBrowser().from("money_moves").insert(move).select(MOVE_COLUMNS).single();
  if (error) return false;
  patchBook((b) => ({ ...b, moves: [...b.moves, data] }));
  return true;
}

/** Saves changes to one deposit, transfer or correction; false if saving failed. */
export async function updateMove(id: string, patch: NewMoneyMove): Promise<boolean> {
  if (!supabaseConfigured) {
    updateMockMove(id, patch);
    return true;
  }
  const { data, error } = await supabaseBrowser().from("money_moves").update(patch).eq("id", id).select(MOVE_COLUMNS).single();
  if (error) return false;
  patchBook((b) => ({ ...b, moves: b.moves.map((m) => (m.id === id ? data : m)) }));
  return true;
}

/** Deletes one deposit or transfer; false if deleting failed. */
export async function deleteMove(id: string): Promise<boolean> {
  if (!supabaseConfigured) {
    deleteMockMove(id);
    return true;
  }
  const { error } = await supabaseBrowser().from("money_moves").delete().eq("id", id);
  if (error) return false;
  patchBook((b) => ({ ...b, moves: b.moves.filter((m) => m.id !== id) }));
  return true;
}

/** Adds a monthly deposit or transfer; posts it right away if today is its day. False if saving failed. */
export async function addRecurring(rule: NewRecurringMove): Promise<boolean> {
  if (!supabaseConfigured) {
    addMockRecurring(rule);
    postMockRecurring();
    return true;
  }
  const { data, error } = await supabaseBrowser().from("recurring_moves").insert(rule).select(RECURRING_COLUMNS).single();
  if (error) return false;
  patchBook((b) => ({ ...b, recurring: [...b.recurring, data] }));
  await postAndRefresh();
  return true;
}

/** Pauses or resumes a rule (resuming skips the paused months); false if saving failed. */
export async function setRecurringActive(id: string, active: boolean): Promise<boolean> {
  if (!supabaseConfigured) {
    setMockRecurringActive(id, active);
    if (active) postMockRecurring();
    return true;
  }
  // The database refuses to resume a rule whose account is archived.
  const { data, error } = await supabaseBrowser().from("recurring_moves").update({ active }).eq("id", id).select(RECURRING_COLUMNS).single();
  if (error) return false;
  patchBook((b) => ({ ...b, recurring: b.recurring.map((r) => (r.id === id ? data : r)) }));
  // Resumed on its day: post it now rather than on the next load.
  if (active) await postAndRefresh();
  return true;
}

/** Deletes a rule; the moves it already posted stay. False if deleting failed. */
export async function deleteRecurring(id: string): Promise<boolean> {
  if (!supabaseConfigured) {
    deleteMockRecurring(id);
    return true;
  }
  const { error } = await supabaseBrowser().from("recurring_moves").delete().eq("id", id);
  if (error) return false;
  patchBook((b) => ({ ...b, recurring: b.recurring.filter((r) => r.id !== id) }));
  return true;
}
