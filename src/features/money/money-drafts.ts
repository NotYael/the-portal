import { isISODate } from "@/lib/dates";
import { mediumDate, parseAmount } from "@/lib/format";
import type { MoveKind } from "@/lib/money";
import type { Account, ISODate, NewMoneyMove, NewRecurringMove } from "@/lib/types";
import { validateAmount } from "../expenses/expense-draft";

// ---------- accounts ----------

/** Account form values as typed. */
export interface AccountDraft {
  name: string;
  color: string;
  initial_balance: string;
  balance_since: string;
}

export type AccountErrors = Partial<Record<keyof AccountDraft, string>>;

export const MAX_ACTIVE_ACCOUNTS = 30;

/** Colors offered to a new account, in turn. */
export const ACCOUNT_COLORS = ["#2F5BFF", "#9B4DCA", "#2E9E5B", "#E0661F", "#D6336C", "#0F9AA8", "#B8860B", "#7C8594"];

const BALANCE = /^-?\s*₱?\s*(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?\s*k?$/i;

/** A balance as typed: "10k", "-2,500.50" or "" (0). Negative is fine, e.g. a credit card. */
export function parseBalance(raw: string): { value: number | null; error?: string } {
  const text = raw.trim();
  if (!text) return { value: 0 };
  const value = parseAmount(text.replace("-", "")) * (text.startsWith("-") ? -1 : 1);
  if (!BALANCE.test(text) || !Number.isFinite(value)) return { value: null, error: "Use a number, e.g. 10,000 or -2,500." };
  if (Math.abs(value) >= 1e10) return { value: null, error: "That amount is too large." };
  return { value: Math.round(value * 100) / 100 };
}

/**
 * Checks an account form against the user's other accounts (`others`: every
 * account except this one). Balances may be negative, e.g. a credit card.
 */
export function validateAccount(
  draft: AccountDraft,
  others: readonly Account[],
  today: ISODate,
): { errors: AccountErrors; value: Omit<Account, "id" | "sort_order" | "archived" | "allow_negative"> | null } {
  const errors: AccountErrors = {};
  const name = draft.name.trim().replace(/\s+/g, " ");
  if (!name) errors.name = "Give it a name.";
  else if (name.length > 40) errors.name = "Keep it under 40 characters.";
  else if (others.some((a) => a.name.toLowerCase() === name.toLowerCase())) errors.name = "You already have an account with this name.";
  if (!/^#[0-9A-Fa-f]{6}$/.test(draft.color)) errors.color = "Pick a color.";
  const balance = parseBalance(draft.initial_balance);
  if (balance.error) errors.initial_balance = balance.error;
  if (!isISODate(draft.balance_since)) errors.balance_since = "Pick a date.";
  else if (draft.balance_since > today) errors.balance_since = "Pick today or an earlier date.";
  if (Object.keys(errors).length > 0 || balance.value === null) return { errors, value: null };
  return {
    errors,
    value: { name, color: draft.color.toUpperCase(), initial_balance: balance.value, balance_since: draft.balance_since },
  };
}

// ---------- deposits and transfers ----------

export { moveKind, type MoveKind } from "@/lib/money";

/** The form's values as typed; `from` / `to` are ignored when the kind doesn't use them. */
export interface MoveDraft {
  from: string;
  to: string;
  amount: string;
  moved_on: string;
  note: string;
}

export type MoveErrors = Partial<Record<keyof MoveDraft, string>>;

/**
 * Checks a move. A move dated before an account's balance date wouldn't change
 * that balance, so it's refused rather than silently ignored. Only active
 * accounts are allowed, plus `keep` (the accounts a move being edited already uses).
 * An edited move may keep its date (`keepDate`) on those same accounts even
 * if a balance date moved later since; a newly picked account is checked.
 */
export function validateMove(
  draft: MoveDraft,
  kind: MoveKind,
  accounts: readonly Account[],
  today: ISODate,
  keep: readonly (string | null)[] = [],
  keepDate?: ISODate,
): { errors: MoveErrors; value: NewMoneyMove | null } {
  const errors: MoveErrors = {};
  const usable = accounts.filter((a) => !a.archived || keep.includes(a.id));
  const from = kind === "in" ? undefined : usable.find((a) => a.id === draft.from);
  const to = kind === "out" ? undefined : usable.find((a) => a.id === draft.to);
  if (kind !== "in" && !from) errors.from = "Pick an account.";
  if (kind !== "out" && !to) errors.to = "Pick an account.";
  else if (from && to && from.id === to.id) errors.to = "Pick a different account.";
  const { amount, error } = validateAmount(draft.amount);
  if (error) errors.amount = error;
  if (!isISODate(draft.moved_on)) errors.moved_on = "Pick a date.";
  else if (draft.moved_on > today) errors.moved_on = "Pick today or an earlier date.";
  else {
    const kept = (a: Account) => draft.moved_on === keepDate && keep.includes(a.id);
    const late = [from, to].find((a) => a && draft.moved_on < a.balance_since && !kept(a));
    if (late) errors.moved_on = `Pick ${mediumDate(late.balance_since)} or later: ${late.name}’s balance starts then.`;
  }
  const note = draft.note.trim();
  if (note.length > 200) errors.note = "Keep it under 200 characters.";
  if (Object.keys(errors).length > 0 || amount === null) return { errors, value: null };
  return {
    errors,
    value: { from_account_id: from?.id ?? null, to_account_id: to?.id ?? null, amount, moved_on: draft.moved_on, note },
  };
}

// ---------- monthly deposits and transfers ----------

export interface RecurringDraft extends Omit<MoveDraft, "moved_on"> {
  day: string;
}

export type RecurringErrors = Partial<Record<keyof RecurringDraft, string>>;

/** Checks a monthly rule: the same account and amount rules as a move, plus a day from 1 to 31. */
export function validateRecurring(
  draft: RecurringDraft,
  kind: Exclude<MoveKind, "out">,
  accounts: readonly Account[],
  today: ISODate,
): { errors: RecurringErrors; value: NewRecurringMove | null } {
  // Its dates are in the future, so balance dates don't apply; archived accounts are still refused.
  const anyDate = accounts.map((a) => ({ ...a, balance_since: "0000-01-01" }));
  const move = validateMove({ ...draft, moved_on: today }, kind, anyDate, today);
  const errors: RecurringErrors = { ...move.errors };
  delete (errors as MoveErrors).moved_on;
  const day = /^\d{1,2}$/.test(draft.day) ? Number(draft.day) : NaN;
  if (!(day >= 1 && day <= 31)) errors.day = "Pick a day from 1 to 31.";
  if (Object.keys(errors).length > 0 || !move.value) return { errors, value: null };
  const { from_account_id, to_account_id, amount, note } = move.value;
  return { errors, value: { from_account_id, to_account_id, amount, note, day_of_month: day } };
}

/** 1 → "1st", 22 → "22nd". */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${suffix}`;
}
