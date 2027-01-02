"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, Select, TextInput } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { addRecurring, deleteRecurring, setRecurringActive, type ExpenseBook } from "@/lib/data/expense-book";
import { mediumDate, pesoExact } from "@/lib/format";
import { activeAccounts } from "@/lib/money";
import { useAmountsHidden } from "@/lib/use-amounts-hidden";
import type { ISODate, RecurringMove } from "@/lib/types";
import { moveKind, ordinal, validateRecurring, type RecurringDraft, type RecurringErrors } from "../money/money-drafts";

/** Monthly deposits and transfers: the database posts them on their day (and catches up when you next open the app). */
export function RecurringCard({ book, today }: { book: ExpenseBook; today: ISODate }) {
  const toast = useToast();
  const hidden = useAmountsHidden();
  const active = activeAccounts(book.accounts);
  const name = (id: string | null) => book.accounts.find((a) => a.id === id)?.name ?? "—";
  const [kind, setKind] = useState<"in" | "transfer">("in");
  // Different accounts on each side, so switching to Transfer is valid straight away.
  const empty = (): RecurringDraft => ({ from: (active[1] ?? active[0])?.id ?? "", to: active[0]?.id ?? "", amount: "", note: "", day: "15" });
  const [draft, setDraft] = useState(empty);
  const [errors, setErrors] = useState<RecurringErrors>({});
  const [busy, setBusy] = useState<string | null>(null);
  const set = <K extends keyof RecurringDraft>(key: K, value: RecurringDraft[K]) => setDraft({ ...draft, [key]: value });

  const archivedAccount = (r: RecurringMove) =>
    book.accounts.find((a) => a.archived && (a.id === r.from_account_id || a.id === r.to_account_id));
  const describe = (r: RecurringMove) =>
    moveKind(r) === "transfer" ? `${name(r.from_account_id)} → ${name(r.to_account_id)}` : `Into ${name(r.to_account_id)}`;

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const { errors, value } = validateRecurring(draft, kind, book.accounts, today);
    setErrors(errors);
    if (!value) return;
    setBusy("new");
    const ok = await addRecurring(value);
    setBusy(null);
    if (!ok) return toast("Couldn’t save that. Try again.");
    toast(`Added: ${pesoExact(value.amount)} every ${ordinal(value.day_of_month)}`);
    setDraft(empty());
  };

  const toggle = async (r: RecurringMove) => {
    setBusy(r.id);
    const ok = await setRecurringActive(r.id, !r.active);
    setBusy(null);
    toast(ok ? (r.active ? "Paused" : "Resumed") : "Couldn’t save that. Try again.");
  };

  const remove = async (r: RecurringMove) => {
    setBusy(r.id);
    const ok = await deleteRecurring(r.id);
    setBusy(null);
    toast(ok ? "Deleted. Deposits it already made stay." : "Couldn’t delete that. Try again.");
  };

  const accountSelect = (key: "from" | "to", label: string) => (
    <Field id={`rec-${key}`} label={label} error={errors[key]} className="flex-[1_1_140px]">
      <Select id={`rec-${key}`} value={draft[key]} onChange={(e) => set(key, e.target.value)}>
        {active.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </Select>
    </Field>
  );

  return (
    <Card aria-labelledby="recurring-title" gap="gap-3">
      <CardHeader
        title={<span id="recurring-title">Every month</span>}
        aside={<span className="text-[13px] text-muted">Salary, allowance or a monthly transfer to savings</span>}
      />
      {book.recurring.length ? (
        <ul className="m-0 flex list-none flex-col p-0">
          {book.recurring.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-line py-2.5 last:border-b-0">
              <div className="flex min-w-0 flex-col">
                <span className="text-sm font-semibold">
                  {pesoExact(r.amount)} · {describe(r)} · every {ordinal(r.day_of_month)}
                </span>
                <span className="text-[13px] text-muted">
                  {r.active
                    ? `Next on ${mediumDate(r.next_on)}`
                    : archivedAccount(r)
                      ? `Paused: restore ${archivedAccount(r)!.name} to resume`
                      : "Paused"}
                  {r.note ? ` · ${r.note}` : ""}
                </span>
              </div>
              <span className="flex gap-2">
                {/* A rule on an archived account can't resume until the account is restored. */}
                {r.active || !archivedAccount(r) ? (
                  <Button size="sm" onClick={() => void toggle(r)} disabled={busy === r.id}>
                    {r.active ? "Pause" : "Resume"}
                  </Button>
                ) : null}
                <Button size="sm" variant="danger-outline" onClick={() => void remove(r)} disabled={busy === r.id} aria-label={`Delete ${describe(r)} every ${ordinal(r.day_of_month)}`}>
                  Delete
                </Button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-sm text-muted">Nothing repeats yet.</p>
      )}

      {/* The form shows amounts in inputs, so it's locked while amounts are hidden. */}
      {hidden || active.length === 0 ? null : (
        <form onSubmit={add} aria-labelledby="new-recurring-title" className="flex flex-col gap-2 border-t border-line pt-4" noValidate>
          <h3 id="new-recurring-title" className="m-0 text-[15px] font-semibold">
            Add one
          </h3>
          <div className="flex flex-wrap items-end gap-3">
            <Field id="rec-kind" label="What" className="flex-[1_1_140px]">
              <Select id="rec-kind" value={kind} onChange={(e) => setKind(e.target.value as "in" | "transfer")}>
                <option value="in">Money in</option>
                {active.length > 1 ? <option value="transfer">Transfer</option> : null}
              </Select>
            </Field>
            {kind === "transfer" ? accountSelect("from", "From") : null}
            {accountSelect("to", kind === "transfer" ? "To" : "Into")}
            <Field id="rec-amount" label="Amount (₱)" error={errors.amount} className="flex-[1_1_120px]">
              <TextInput id="rec-amount" inputMode="decimal" value={draft.amount} onChange={(e) => set("amount", e.target.value)} invalid={!!errors.amount} className="font-mono" />
            </Field>
            <Field id="rec-day" label="Day of the month" error={errors.day} hint="29th–31st use the last day in shorter months." className="flex-[1_1_150px]">
              <Select id="rec-day" value={draft.day} onChange={(e) => set("day", e.target.value)}>
                {Array.from({ length: 31 }, (_, i) => (
                  <option key={i + 1} value={String(i + 1)}>
                    {ordinal(i + 1)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field id="rec-note" label="Note (optional)" error={errors.note} className="flex-[1_1_160px]">
              <TextInput id="rec-note" placeholder="e.g. Salary" maxLength={200} value={draft.note} onChange={(e) => set("note", e.target.value)} />
            </Field>
            <Button type="submit" variant="dark" disabled={busy === "new"}>
              + Add
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}
