"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { BarLabelButtons } from "@/components/charts/bar-labels";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dot } from "@/components/ui/dot";
import { Field, Select, TextInput } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { addExpenses, addMove, deleteMove, updateMove } from "@/lib/data/expense-book";
import { monthKeyOf } from "@/lib/dates";
import { groupThousands, monthLong, monthShortMaybeYear, monthShortYear, peso, pesoExact, shortDate } from "@/lib/format";
import {
  accountBalances,
  accountChoices,
  activeAccounts,
  balanceAtMonthEnds,
  balanceCorrection,
  balanceMonths,
  monthCashFlow,
  totalBalance,
} from "@/lib/money";
import { useAmountsHidden } from "@/lib/use-amounts-hidden";
import type { Account, Expense, ISODate, MoneyMove, MonthKey } from "@/lib/types";
import { TrendChart } from "../expenses/charts";
import { validateAmount } from "../expenses/expense-draft";
import { moveKind, parseBalance, validateMove, type MoveDraft, type MoveErrors, type MoveKind } from "./money-drafts";

/** The open form: a new move of a kind, a move being edited, or a balance correction. */
type Opening = { kind: MoveKind; editing: MoneyMove | null } | { kind: "correct"; accountId: string };
type Open = Opening & { key: number };

/**
 * Money tracking's part of the Expenses page: every account's balance, the
 * Add money / Transfer / Correct balance forms, and the selected month's
 * moves with edit and delete. Expenses lower the balance of the account they
 * were paid with (lib/money.ts).
 */
export function MoneyPanel({
  accounts,
  expenses,
  moves,
  month,
  today,
  feeCategoryId,
  onSelectMonth,
}: {
  accounts: Account[];
  expenses: Expense[];
  moves: MoneyMove[];
  /** The month whose moves are listed; null in the year view. */
  month: MonthKey | null;
  today: ISODate;
  /** Where a transfer fee goes as an expense (the "Other" category); null hides the fee field. */
  feeCategoryId: string | null;
  onSelectMonth: (key: MonthKey) => void;
}) {
  const hidden = useAmountsHidden();
  const [open, setOpen] = useState<Open | null>(null);
  const active = activeAccounts(accounts);
  const balances = accountBalances(accounts, expenses, moves);
  const total = totalBalance(accounts, balances);
  const flow = month ? monthCashFlow(accounts, expenses, moves, month) : null;
  const show = (next: Opening) => {
    setOpen((o) => ({ ...next, key: (o?.key ?? 0) + 1 }));
    // Into the form's first field (focus also scrolls it into view).
    requestAnimationFrame(() => document.querySelector<HTMLElement>("#money-form select, #money-form input")?.focus());
  };
  const toggleNew = (kind: MoveKind) =>
    addingNew(kind) ? setOpen(null) : show({ kind, editing: null });
  const close = () => setOpen(null);
  const addingNew = (kind: MoveKind) => open?.kind === kind && "editing" in open && !open.editing;
  const correcting = open?.kind === "correct" ? active.find((a) => a.id === open.accountId) : undefined;

  return (
    <Card aria-labelledby="money-title" gap="gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="money-title" className="m-0 font-display text-xl font-bold">
            Your money
          </h2>
          <span className={`font-mono text-[28px] leading-tight ${!hidden && total < 0 ? "text-warn-ink" : ""}`}>{peso(total)}</span>
          <span className="text-[13px] text-muted">
            Across {active.length} account{active.length === 1 ? "" : "s"} ·{" "}
            <Link href="/settings" className="text-muted underline hover:text-ink">
              Manage accounts
            </Link>
          </span>
        </div>
        {/* The forms show amounts in inputs, so they're locked while amounts are hidden. */}
        {hidden || active.length === 0 ? null : (
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" aria-expanded={addingNew("in")} aria-controls="money-form" onClick={() => toggleNew("in")}>
              + Add money
            </Button>
            {active.length > 1 ? (
              <Button aria-expanded={addingNew("transfer")} aria-controls="money-form" onClick={() => toggleNew("transfer")}>
                Transfer
              </Button>
            ) : null}
          </div>
        )}
      </div>

      {flow && month ? (
        <dl aria-label={`Money in ${monthLong(month)}`} className="m-0 grid grid-cols-3 gap-2.5 rounded-[12px] bg-bg px-3.5 py-3 text-[13px]">
          <div>
            <dt className="text-muted">Added in {monthLong(month)}</dt>
            <dd className="m-0 font-mono text-base">{peso(flow.added)}</dd>
          </div>
          <div>
            <dt className="text-muted">Spent</dt>
            <dd className="m-0 font-mono text-base">{peso(flow.spent)}</dd>
          </div>
          <div>
            <dt className="text-muted">Net change</dt>
            {/* The sign and color would give the amount away while it's hidden. */}
            <dd className={`m-0 font-mono text-base ${hidden ? "" : flow.net < 0 ? "text-warn-ink" : "text-accent-ink"}`}>
              {!hidden && flow.net > 0 ? "+" : ""}
              {peso(flow.net)}
            </dd>
          </div>
        </dl>
      ) : null}

      {active.length === 0 ? (
        <p className="m-0 text-sm text-muted">
          You have no accounts yet. <Link href="/settings">Add one in Settings</Link> to start tracking.
        </p>
      ) : (
        <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2.5 p-0">
          {active.map((a) => (
            <li key={a.id} className="flex min-w-0 flex-col gap-1 rounded-[12px] border border-line bg-bg px-3.5 py-3">
              <span className="flex min-w-0 items-center gap-2 text-[13px] font-semibold">
                <Dot color={a.color} />
                <span className="truncate">{a.name}</span>
              </span>
              {/* A credit card may go below zero; any other account gets a warning. Both give the amount away, so not while hidden. */}
              <span className={`font-mono text-lg ${!hidden && balances[a.id] < 0 && !a.allow_negative ? "text-warn-ink" : ""}`}>
                {peso(balances[a.id])}
              </span>
              {!hidden && balances[a.id] < 0 && !a.allow_negative ? (
                <span className="text-xs font-semibold text-warn-ink">Below zero</span>
              ) : null}
              {hidden ? null : (
                <button
                  type="button"
                  onClick={() => show({ kind: "correct", accountId: a.id })}
                  aria-label={`Correct ${a.name}’s balance`}
                  className="min-h-8 cursor-pointer self-start p-0 text-left text-xs text-muted underline hover:text-ink"
                >
                  Correct balance
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {open && !hidden ? (
        <div id="money-form">
          {open.kind === "correct" ? (
            correcting ? (
              <CorrectionForm key={open.key} account={correcting} balance={balances[correcting.id]} today={today} onDone={close} />
            ) : null
          ) : (
            <MoveForm
              key={open.key}
              kind={open.kind}
              editing={open.editing}
              accounts={accounts}
              today={today}
              feeCategoryId={feeCategoryId}
              onDone={close}
            />
          )}
        </div>
      ) : null}

      {month ? (
        // Remount on the switch so the chart redraws its value labels (they're drawn once per chart).
        <BalanceTrend key={hidden ? "hidden" : "shown"} accounts={accounts} expenses={expenses} moves={moves} month={month} onSelectMonth={onSelectMonth} />
      ) : null}

      {month ? (
        <MoveList month={month} accounts={accounts} moves={moves} onEdit={(m) => show({ kind: moveKind(m), editing: m })} />
      ) : null}
    </Card>
  );
}

const TITLES: Record<MoveKind, [string, string]> = {
  in: ["Add money to an account", "Edit money in"],
  transfer: ["Move money between accounts", "Edit transfer"],
  out: ["Take money out of an account", "Edit money out"],
};

function MoveForm({
  kind,
  editing,
  accounts,
  today,
  feeCategoryId,
  onDone,
}: {
  kind: MoveKind;
  editing: MoneyMove | null;
  accounts: Account[];
  today: ISODate;
  feeCategoryId: string | null;
  onDone: () => void;
}) {
  const toast = useToast();
  const active = activeAccounts(accounts);
  const keep = editing ? [editing.from_account_id, editing.to_account_id] : [];
  const [draft, setDraft] = useState<MoveDraft>(() =>
    editing
      ? {
          from: editing.from_account_id ?? "",
          to: editing.to_account_id ?? "",
          amount: groupThousands(editing.amount),
          moved_on: editing.moved_on,
          note: editing.note,
        }
      : { from: active[0]?.id ?? "", to: (kind === "transfer" ? active[1] : active[0])?.id ?? "", amount: "", moved_on: today, note: "" },
  );
  const [errors, setErrors] = useState<MoveErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // A new transfer can carry a fee (InstaPay, ATM): it's logged as an expense from the "from" account.
  const withFee = kind === "transfer" && !editing && feeCategoryId !== null;
  const [fee, setFee] = useState("");
  const [feeError, setFeeError] = useState<string | null>(null);
  const set = <K extends keyof MoveDraft>(key: K, value: MoveDraft[K]) => setDraft({ ...draft, [key]: value });
  const id = (name: string) => `move-${name}`;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const { errors, value } = validateMove(draft, kind, accounts, today, keep, editing?.moved_on);
    const feeAmount = withFee && fee.trim() ? validateAmount(fee) : { amount: null };
    setErrors(errors);
    setFeeError(feeAmount.error ?? null);
    if (!value || feeAmount.error) return;
    setSaving(true);
    setSaveError(null);
    const saved = editing ? await updateMove(editing.id, value) : await addMove(value);
    if (!saved) {
      setSaving(false);
      setSaveError("Couldn’t save that. Try again.");
      return;
    }
    const name = (accountId: string | null) => accounts.find((a) => a.id === accountId)?.name ?? "";
    if (feeAmount.amount !== null && feeCategoryId && value.from_account_id) {
      const feeSaved = await addExpenses([
        {
          category_id: feeCategoryId,
          amount: feeAmount.amount,
          spent_on: value.moved_on,
          description: `Transfer fee (${name(value.from_account_id)} → ${name(value.to_account_id)})`.slice(0, 200),
          account_id: value.from_account_id,
          source: "manual",
        },
      ]);
      if (!feeSaved) toast("The transfer is saved, but the fee isn’t. Add it as an expense.");
    }
    setSaving(false);
    toast(
      editing
        ? "Saved your changes"
        : kind === "transfer"
          ? `Moved ${pesoExact(value.amount)} from ${name(value.from_account_id)} to ${name(value.to_account_id)}`
          : `Added ${pesoExact(value.amount)} to ${name(value.to_account_id)}`,
    );
    onDone();
  };

  const accountSelect = (key: "from" | "to") => (
    <Select id={id(key)} value={draft[key]} onChange={(e) => set(key, e.target.value)} aria-invalid={!!errors[key] || undefined}>
      {accountChoices(accounts, draft[key]).map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
    </Select>
  );

  return (
    <form onSubmit={onSubmit} aria-labelledby="move-title" className="flex flex-col gap-3 rounded-[12px] bg-bg p-4" noValidate>
      <h3 id="move-title" className="m-0 text-[15px] font-semibold">
        {TITLES[kind][editing ? 1 : 0]}
      </h3>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
        {kind !== "in" ? (
          <Field id={id("from")} label={kind === "out" ? "Out of" : "From"} error={errors.from}>
            {accountSelect("from")}
          </Field>
        ) : null}
        {kind !== "out" ? (
          <Field id={id("to")} label={kind === "transfer" ? "To" : "Into"} error={errors.to}>
            {accountSelect("to")}
          </Field>
        ) : null}
        <Field id={id("amount")} label="Amount (₱)" error={errors.amount}>
          <TextInput
            id={id("amount")}
            inputMode="decimal"
            placeholder="0.00"
            value={draft.amount}
            onChange={(e) => set("amount", e.target.value)}
            invalid={!!errors.amount}
            className="font-mono"
          />
        </Field>
        {withFee ? (
          <Field id={id("fee")} label="Fee (₱, optional)" error={feeError} hint="Logged as an expense from the From account.">
            <TextInput
              id={id("fee")}
              inputMode="decimal"
              placeholder="e.g. 15"
              value={fee}
              onChange={(e) => setFee(e.target.value)}
              invalid={!!feeError}
              className="font-mono"
            />
          </Field>
        ) : null}
        <Field id={id("date")} label="Date" error={errors.moved_on}>
          <TextInput
            id={id("date")}
            type="date"
            max={today}
            value={draft.moved_on}
            onChange={(e) => set("moved_on", e.target.value)}
            invalid={!!errors.moved_on}
          />
        </Field>
        <Field id={id("note")} label="Note (optional)" error={errors.note}>
          <TextInput
            id={id("note")}
            placeholder={kind === "transfer" ? "e.g. ATM withdrawal" : "e.g. Salary"}
            maxLength={200}
            value={draft.note}
            onChange={(e) => set("note", e.target.value)}
            invalid={!!errors.note}
          />
        </Field>
      </div>
      {saveError ? (
        <p role="alert" className="m-0 text-sm text-warn-ink">
          {saveError}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={saving}>
          {saving ? "Saving…" : editing ? "Save changes" : kind === "transfer" ? "Move money" : "Add money"}
        </Button>
      </div>
    </form>
  );
}

/**
 * "What's actually in it?": logs the difference from the computed balance as
 * money in or out, dated today, so the balance matches the real one.
 */
function CorrectionForm({ account, balance, today, onDone }: { account: Account; balance: number; today: ISODate; onDone: () => void }) {
  const toast = useToast();
  const [actual, setActual] = useState(groupThousands(balance));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fieldId = "correct-actual";

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const parsed = parseBalance(actual);
    if (parsed.value === null) return setError(parsed.error ?? "Enter the balance.");
    setError(null);
    const fix = balanceCorrection(account.id, balance, parsed.value, today);
    if (!fix) {
      toast(`${account.name} already shows ${pesoExact(parsed.value)}`);
      return onDone();
    }
    setSaving(true);
    const saved = await addMove(fix);
    setSaving(false);
    if (!saved) return setError("Couldn’t save that. Try again.");
    toast(`${account.name} now shows ${pesoExact(parsed.value)}`);
    onDone();
  };

  return (
    <form onSubmit={onSubmit} aria-labelledby="correct-title" className="flex flex-col gap-3 rounded-[12px] bg-bg p-4" noValidate>
      <h3 id="correct-title" className="m-0 text-[15px] font-semibold">
        Correct {account.name}’s balance
      </h3>
      <p className="m-0 text-[13px] text-muted">
        Enter what’s really in {account.name}. The difference from {pesoExact(balance)} is logged today as a balance correction,
        which you can edit or delete like any other move.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Field id={fieldId} label="Actual balance (₱)" error={error} className="flex-[0_1_220px]">
          <TextInput
            id={fieldId}
            inputMode="decimal"
            value={actual}
            onChange={(e) => setActual(e.target.value)}
            invalid={!!error}
            className="font-mono"
          />
        </Field>
        <div className="flex gap-2">
          <Button onClick={onDone}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={saving}>
            {saving ? "Saving…" : "Save balance"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function MoveList({
  month,
  accounts,
  moves,
  onEdit,
}: {
  month: MonthKey;
  accounts: Account[];
  moves: MoneyMove[];
  onEdit: (move: MoneyMove) => void;
}) {
  const toast = useToast();
  const hidden = useAmountsHidden();
  const [busy, setBusy] = useState<string | null>(null);
  const name = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? "—";
  const shown = moves
    .filter((m) => monthKeyOf(m.moved_on) === month)
    .sort((a, b) => b.moved_on.localeCompare(a.moved_on) || b.created_at.localeCompare(a.created_at));
  const label = (m: MoneyMove) =>
    ({ in: `Into ${name(m.to_account_id)}`, out: `Out of ${name(m.from_account_id)}`, transfer: `${name(m.from_account_id)} → ${name(m.to_account_id)}` })[
      moveKind(m)
    ];
  const sign = (m: MoneyMove) => ({ in: "+", out: "−", transfer: "" })[moveKind(m)];

  const remove = async (m: MoneyMove) => {
    setBusy(m.id);
    const deleted = await deleteMove(m.id);
    setBusy(null);
    if (!deleted) {
      toast("Couldn’t delete that. Try again.");
      return;
    }
    const { from_account_id, to_account_id, amount, moved_on, note } = m;
    toast(`Deleted ${label(m)}`, {
      label: "Undo",
      onClick: () =>
        void addMove({ from_account_id, to_account_id, amount, moved_on, note }).then((restored) => {
          if (!restored) toast("Couldn’t restore that. Add it again.");
        }),
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <h3 className="m-0 text-[15px] font-semibold">Money in, out and transfers · {monthLong(month)}</h3>
      {shown.length === 0 ? (
        <p className="m-0 text-sm text-muted">Nothing added or moved this month.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {shown.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 border-b border-line py-2.5 last:border-b-0">
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-semibold">{label(m)}</span>
                <span className="truncate text-[13px] text-muted">
                  {shortDate(m.moved_on)}
                  {m.note ? ` · ${m.note}` : ""}
                </span>
              </div>
              <span className="flex shrink-0 items-center gap-1">
                <span className="font-mono text-sm">
                  {sign(m)}
                  {pesoExact(m.amount)}
                </span>
                {/* Editing shows the amount in an input, so it's locked while amounts are hidden. */}
                {hidden ? null : (
                  <Button size="sm" variant="ghost" aria-label={`Edit ${label(m)} on ${shortDate(m.moved_on)}`} onClick={() => onEdit(m)}>
                    Edit
                  </Button>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Delete ${label(m)} on ${shortDate(m.moved_on)}`}
                  disabled={busy === m.id}
                  onClick={() => void remove(m)}
                >
                  ×
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The total at each month end, for up to six months: the same bars as Expenses' trend, tap one to open it. */
function BalanceTrend({
  accounts,
  expenses,
  moves,
  month,
  onSelectMonth,
}: {
  accounts: Account[];
  expenses: Expense[];
  moves: MoneyMove[];
  month: MonthKey;
  onSelectMonth: (key: MonthKey) => void;
}) {
  const months = balanceMonths(accounts, month);
  if (months.length < 2) return null;
  const series = balanceAtMonthEnds(accounts, expenses, moves, months);
  const spansYears = months[0].slice(0, 4) !== months[months.length - 1].slice(0, 4);
  return (
    <div className="flex flex-col gap-1">
      <h3 className="m-0 text-[15px] font-semibold">Total at each month end</h3>
      <TrendChart
        series={series}
        selected={month}
        onSelect={onSelectMonth}
        ariaLabel={`Total at each month end: ${series.map((s) => `${monthShortYear(s.key)} ${peso(s.total)}`).join(", ")}`}
      />
      <BarLabelButtons
        items={series.map((s) => ({
          key: s.key,
          label: monthShortMaybeYear(s.key, spansYears),
          ariaLabel: `Open ${monthLong(s.key)}: ${peso(s.total)} at month end`,
          selected: s.key === month,
          onClick: () => onSelectMonth(s.key),
        }))}
      />
    </div>
  );
}
