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
} from "../types";
import {
  addAccount as addMockAccount,
  addExpenses as addMockExpenses,
  addMove as addMockMove,
  deleteMove as deleteMockMove,
  updateAccount as updateMockAccount,
  updateMove as updateMockMove,
  deleteExpense as deleteMockExpense,
  saveExpenseSettings as saveMockSettings,
  updateExpense as updateMockExpense,
  usePortalData,
  withSavedSettings,
} from "./store";
import { ACCOUNT_COLUMNS, CATEGORY_COLUMNS, EXPENSE_COLUMNS, HISTORY_COLUMNS, MOVE_COLUMNS, SETTINGS_COLUMNS } from "./columns";
import { fetchAllPages } from "./fetch-all";

export interface ExpenseBook {
  expenses: Expense[];
  categories: Category[];
  settings: ExpenseSettings;
  budgetHistory: BudgetHistoryRow[];
  accounts: Account[];
  moves: MoneyMove[];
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
    // RLS scopes every query to the signed-in user.
    const [expenses, categories, settings, history, accounts, moves] = await Promise.all([
      loadExpenses(),
      supabase.from("categories").select(CATEGORY_COLUMNS).order("sort_order"),
      supabase.from("expense_settings").select(SETTINGS_COLUMNS).maybeSingle(),
      supabase.from("budget_history").select(HISTORY_COLUMNS).order("effective_month"),
      supabase.from("accounts").select(ACCOUNT_COLUMNS).order("sort_order").order("created_at"),
      loadMoves(),
    ]);
    if (!expenses || categories.error || settings.error || !settings.data || history.error || accounts.error || !moves) {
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
