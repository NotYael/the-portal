"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dot } from "@/components/ui/dot";
import { Field, Select, TextInput } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { addMove, deleteMove } from "@/lib/data/expense-book";
import { monthKeyOf } from "@/lib/dates";
import { monthLong, peso, pesoExact, shortDate } from "@/lib/format";
import { accountBalances, activeAccounts, totalBalance } from "@/lib/money";
import { useAmountsHidden } from "@/lib/use-amounts-hidden";
import type { Account, Expense, ISODate, MoneyMove, MonthKey } from "@/lib/types";
import { validateMove, type MoveDraft, type MoveErrors } from "./money-drafts";

type Mode = "deposit" | "transfer";

/**
 * Money tracking's part of the Expenses page: every account's balance, the
 * Add money and Transfer forms, and the selected month's moves. Expenses
 * lower the balance of the account they were paid with (lib/money.ts).
 */
export function MoneyPanel({
  accounts,
  expenses,
  moves,
  month,
  today,
}: {
  accounts: Account[];
  expenses: Expense[];
  moves: MoneyMove[];
  /** The month whose moves are listed; null in the year view. */
  month: MonthKey | null;
  today: ISODate;
}) {
  const hidden = useAmountsHidden();
  const [mode, setMode] = useState<{ kind: Mode; key: number } | null>(null);
  const active = activeAccounts(accounts);
  const balances = accountBalances(accounts, expenses, moves);
  const total = totalBalance(accounts, balances);
  const open = (kind: Mode) => setMode((m) => (m?.kind === kind ? null : { kind, key: (m?.key ?? 0) + 1 }));

  return (
    <Card aria-labelledby="money-title" gap="gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="money-title" className="m-0 font-display text-xl font-bold">
            Your money
          </h2>
          <span className={`font-mono text-[28px] leading-tight ${total < 0 ? "text-warn-ink" : ""}`}>{peso(total)}</span>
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
            <Button variant="primary" aria-expanded={mode?.kind === "deposit"} onClick={() => open("deposit")}>
              + Add money
            </Button>
            {active.length > 1 ? (
              <Button aria-expanded={mode?.kind === "transfer"} onClick={() => open("transfer")}>
                Transfer
              </Button>
            ) : null}
          </div>
        )}
      </div>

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
              <span className={`font-mono text-lg ${balances[a.id] < 0 ? "text-warn-ink" : ""}`}>{peso(balances[a.id])}</span>
            </li>
          ))}
        </ul>
      )}

      {mode && !hidden ? (
        <MoveForm key={mode.key} transfer={mode.kind === "transfer"} accounts={accounts} today={today} onDone={() => setMode(null)} />
      ) : null}

      {month ? <MoveList month={month} accounts={accounts} moves={moves} /> : null}
    </Card>
  );
}

function MoveForm({
  transfer,
  accounts,
  today,
  onDone,
}: {
  transfer: boolean;
  accounts: Account[];
  today: ISODate;
  onDone: () => void;
}) {
  const toast = useToast();
  const active = activeAccounts(accounts);
  const [draft, setDraft] = useState<MoveDraft>({
    from: active[0]?.id ?? "",
    to: (transfer ? active[1] : active[0])?.id ?? "",
    amount: "",
    moved_on: today,
    note: "",
  });
  const [errors, setErrors] = useState<MoveErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const set = <K extends keyof MoveDraft>(key: K, value: MoveDraft[K]) => setDraft({ ...draft, [key]: value });
  const id = (name: string) => `move-${name}`;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const { errors, value } = validateMove(draft, transfer, accounts, today);
    setErrors(errors);
    if (!value) return;
    setSaving(true);
    setSaveError(null);
    const saved = await addMove(value);
    setSaving(false);
    if (!saved) {
      setSaveError("Couldn’t save that. Try again.");
      return;
    }
    const name = (accountId: string | null) => accounts.find((a) => a.id === accountId)?.name ?? "";
    toast(
      transfer
        ? `Moved ${pesoExact(value.amount)} from ${name(value.from_account_id)} to ${name(value.to_account_id)}`
        : `Added ${pesoExact(value.amount)} to ${name(value.to_account_id)}`,
    );
    onDone();
  };

  const accountSelect = (key: "from" | "to") => (
    <Select id={id(key)} value={draft[key]} onChange={(e) => set(key, e.target.value)} aria-invalid={!!errors[key] || undefined}>
      {active.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
    </Select>
  );

  return (
    <form onSubmit={onSubmit} aria-labelledby="move-title" className="flex flex-col gap-3 rounded-[12px] bg-bg p-4" noValidate>
      <h3 id="move-title" className="m-0 text-[15px] font-semibold">
        {transfer ? "Move money between accounts" : "Add money to an account"}
      </h3>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
        {transfer ? (
          <Field id={id("from")} label="From" error={errors.from}>
            {accountSelect("from")}
          </Field>
        ) : null}
        <Field id={id("to")} label={transfer ? "To" : "Into"} error={errors.to}>
          {accountSelect("to")}
        </Field>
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
            placeholder={transfer ? "e.g. ATM withdrawal" : "e.g. Salary"}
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
          {saving ? "Saving…" : transfer ? "Move money" : "Add money"}
        </Button>
      </div>
    </form>
  );
}

function MoveList({ month, accounts, moves }: { month: MonthKey; accounts: Account[]; moves: MoneyMove[] }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const name = (id: string | null) => accounts.find((a) => a.id === id)?.name ?? "—";
  const shown = moves
    .filter((m) => monthKeyOf(m.moved_on) === month)
    .sort((a, b) => b.moved_on.localeCompare(a.moved_on) || b.created_at.localeCompare(a.created_at));
  const label = (m: MoneyMove) => (m.from_account_id ? `${name(m.from_account_id)} → ${name(m.to_account_id)}` : `Into ${name(m.to_account_id)}`);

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
      <h3 className="m-0 text-[15px] font-semibold">Money in and transfers · {monthLong(month)}</h3>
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
                  {m.from_account_id ? "" : "+"}
                  {pesoExact(m.amount)}
                </span>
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
