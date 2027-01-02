import { isISODate } from "@/lib/dates";
import { mediumDate, parseAmount } from "@/lib/format";
import type { Account, ISODate, NewMoneyMove } from "@/lib/types";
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

/**
 * Checks an account form against the user's other accounts (`others`: every
 * account except this one). Balances may be negative, e.g. a credit card.
 */
export function validateAccount(
  draft: AccountDraft,
  others: readonly Account[],
  today: ISODate,
): { errors: AccountErrors; value: Omit<Account, "id" | "sort_order" | "archived"> | null } {
  const errors: AccountErrors = {};
  const name = draft.name.trim().replace(/\s+/g, " ");
  if (!name) errors.name = "Give it a name.";
  else if (name.length > 40) errors.name = "Keep it under 40 characters.";
  else if (others.some((a) => a.name.toLowerCase() === name.toLowerCase())) errors.name = "You already have an account with this name.";
  if (!/^#[0-9A-Fa-f]{6}$/.test(draft.color)) errors.color = "Pick a color.";
  const raw = draft.initial_balance.trim();
  const balance = raw ? parseAmount(raw.replace("-", "")) * (raw.startsWith("-") ? -1 : 1) : 0;
  if (raw && (!BALANCE.test(raw) || !Number.isFinite(balance))) errors.initial_balance = "Use a number, e.g. 10,000 or -2,500.";
  else if (Math.abs(balance) >= 1e10) errors.initial_balance = "That amount is too large.";
  if (!isISODate(draft.balance_since)) errors.balance_since = "Pick a date.";
  else if (draft.balance_since > today) errors.balance_since = "Pick today or an earlier date.";
  if (Object.keys(errors).length > 0) return { errors, value: null };
  return {
    errors,
    value: { name, color: draft.color.toUpperCase(), initial_balance: Math.round(balance * 100) / 100, balance_since: draft.balance_since },
  };
}

// ---------- deposits and transfers ----------

/** Add money (`from` unused) or move it between accounts. */
export interface MoveDraft {
  from: string;
  to: string;
  amount: string;
  moved_on: string;
  note: string;
}

export type MoveErrors = Partial<Record<keyof MoveDraft, string>>;

/**
 * Checks a deposit or transfer. A move dated before an account's balance date
 * wouldn't change that balance, so it's refused rather than silently ignored.
 */
export function validateMove(
  draft: MoveDraft,
  transfer: boolean,
  accounts: readonly Account[],
  today: ISODate,
): { errors: MoveErrors; value: NewMoneyMove | null } {
  const errors: MoveErrors = {};
  const active = accounts.filter((a) => !a.archived);
  const to = active.find((a) => a.id === draft.to);
  const from = transfer ? active.find((a) => a.id === draft.from) : undefined;
  if (transfer && !from) errors.from = "Pick an account.";
  if (!to) errors.to = "Pick an account.";
  else if (from && from.id === to.id) errors.to = "Pick a different account.";
  const { amount, error } = validateAmount(draft.amount);
  if (error) errors.amount = error;
  if (!isISODate(draft.moved_on)) errors.moved_on = "Pick a date.";
  else if (draft.moved_on > today) errors.moved_on = "Pick today or an earlier date.";
  else {
    const late = [from, to].find((a) => a && draft.moved_on < a.balance_since);
    if (late) errors.moved_on = `Pick ${mediumDate(late.balance_since)} or later: ${late.name}’s balance starts then.`;
  }
  const note = draft.note.trim();
  if (note.length > 200) errors.note = "Keep it under 200 characters.";
  if (Object.keys(errors).length > 0 || amount === null || !to) return { errors, value: null };
  return {
    errors,
    value: { from_account_id: from?.id ?? null, to_account_id: to.id, amount, moved_on: draft.moved_on, note },
  };
}
