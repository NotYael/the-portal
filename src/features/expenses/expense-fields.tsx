"use client";

import { Field, Select, TextInput } from "@/components/ui/field";
import { useProfile } from "@/lib/data/profile";
import { accountChoices, untrackedNote } from "@/lib/money";
import type { Account, Category, ISODate } from "@/lib/types";
import type { DraftErrors, ExpenseDraft } from "./expense-draft";

export function ExpenseFields({
  idPrefix,
  draft,
  errors,
  categories,
  accounts,
  today,
  onChange,
}: {
  idPrefix: string;
  draft: ExpenseDraft;
  errors: DraftErrors;
  categories: Category[];
  accounts: Account[];
  today: ISODate;
  onChange: (next: ExpenseDraft) => void;
}) {
  const tracking = useProfile().profile?.moneyTracking ?? false;
  const note = tracking ? untrackedNote(accounts, draft.account_id, draft.spent_on) : null;
  const set = <K extends keyof ExpenseDraft>(key: K, value: ExpenseDraft[K]) => onChange({ ...draft, [key]: value });
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <>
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
      <Field id={id("category")} label="Category" error={errors.category_id}>
        <Select id={id("category")} value={draft.category_id} onChange={(e) => set("category_id", e.target.value)}>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field id={id("date")} label="Date" error={errors.spent_on}>
        <TextInput
          id={id("date")}
          type="date"
          max={today}
          value={draft.spent_on}
          onChange={(e) => set("spent_on", e.target.value)}
          invalid={!!errors.spent_on}
        />
      </Field>
      <Field id={id("pay")} label="Paid with" error={errors.account_id} hint={note}>
        <Select id={id("pay")} value={draft.account_id} onChange={(e) => set("account_id", e.target.value)}>
          {accountChoices(accounts, draft.account_id).map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field id={id("desc")} label="Description" error={errors.description}>
        <TextInput
          id={id("desc")}
          placeholder="e.g. Lunch with team"
          maxLength={200}
          value={draft.description}
          onChange={(e) => set("description", e.target.value)}
          invalid={!!errors.description}
        />
      </Field>
    </>
  );
}
