"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Dot } from "@/components/ui/dot";
import { Checkbox, Field, Select, TextInput } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { PageSkeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import {
  addAccount,
  addRecurring,
  deleteRecurring,
  setRecurringActive,
  updateAccount,
  useExpenseBook,
  type ExpenseBook,
} from "@/lib/data/expense-book";
import { setMoneyTracking, useProfile } from "@/lib/data/profile";
import { useToday } from "@/lib/data/store";
import { accountsCsv, expensesCsv, movesCsv } from "@/lib/csv";
import { groupThousands, mediumDate, peso, pesoExact } from "@/lib/format";
import { accountBalances, activeAccounts, reorderAccounts } from "@/lib/money";
import { MASK } from "@/lib/privacy";
import { useAmountsHidden } from "@/lib/use-amounts-hidden";
import type { Account, ISODate, RecurringMove } from "@/lib/types";
import {
  ACCOUNT_COLORS,
  MAX_ACTIVE_ACCOUNTS,
  moveKind,
  ordinal,
  validateAccount,
  validateRecurring,
  type AccountDraft,
  type AccountErrors,
  type RecurringDraft,
  type RecurringErrors,
} from "../money/money-drafts";
import { PrivacyToggle } from "../privacy/privacy-toggle";

/** /settings: money tracking on or off, and the accounts "Paid with" lists. */
export function SettingsView() {
  const { profile, error } = useProfile();
  const today = useToday();

  if (!profile || !today) {
    if (!error) return <PageSkeleton cards={2} label="Loading settings" />;
    return <SettingsError message={error} />;
  }
  if (!profile.tools.includes("expenses")) {
    return (
      <>
        <PageHeader title="Settings" />
        <p className="m-0 text-sm text-muted">Nothing to set up for your tools yet.</p>
      </>
    );
  }
  return <MoneySettings moneyTracking={profile.moneyTracking} today={today} />;
}

function SettingsError({ message }: { message: string }) {
  return (
    <>
      <PageHeader title="Settings" />
      <p role="alert" className="m-0 rounded-[12px] bg-warn-soft px-4 py-3 text-sm text-warn-ink">
        {message}
      </p>
    </>
  );
}

function MoneySettings({ moneyTracking, today }: { moneyTracking: boolean; today: ISODate }) {
  const { book, error } = useExpenseBook();
  const toast = useToast();
  const [switching, setSwitching] = useState(false);

  if (!book) {
    if (!error) return <PageSkeleton cards={2} label="Loading settings" />;
    return <SettingsError message={error} />;
  }

  const toggle = async (on: boolean) => {
    setSwitching(true);
    const saved = await setMoneyTracking(on);
    setSwitching(false);
    toast(saved ? (on ? "Money tracking is on" : "Money tracking is off") : "Couldn’t save that. Try again.");
  };

  const active = activeAccounts(book.accounts);
  const archived = book.accounts.filter((a) => a.archived);
  const nextOrder = Math.max(0, ...book.accounts.map((a) => a.sort_order)) + 1;
  const balances = accountBalances(book.accounts, book.expenses, book.moves);

  const reorder = async (id: string, step: -1 | 1) => {
    const saved = await Promise.all(reorderAccounts(book.accounts, id, step).map((c) => updateAccount(c.id, { sort_order: c.sort_order })));
    if (saved.includes(false)) toast("Couldn’t save the new order. Try again.");
  };

  return (
    <>
      <PageHeader kicker="Your account" title="Settings" actions={<PrivacyToggle />} />

      <Card aria-labelledby="mode-title" gap="gap-2">
        <h2 id="mode-title" className="m-0 font-display text-xl font-bold">
          Money tracking
        </h2>
        <p className="m-0 text-sm text-muted">
          Give each account a starting balance, add money to it and move money between accounts. Expenses come out of the
          account you paid with. Turn it off to just track spending; your balances stay saved.
        </p>
        <Checkbox
          label="Track balances, deposits and transfers"
          checked={moneyTracking}
          disabled={switching}
          onChange={(e) => void toggle(e.target.checked)}
        />
      </Card>

      <Card aria-labelledby="accounts-title">
        <CardHeader
          title={<span id="accounts-title">Accounts</span>}
          aside={<span className="text-[13px] text-muted">What “Paid with” lists when you log an expense</span>}
        />
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {active.map((a, i) => (
            <li key={a.id}>
              <AccountRow
                account={a}
                accounts={book.accounts}
                moneyTracking={moneyTracking}
                today={today}
                canArchive={active.length > 1}
                balance={moneyTracking ? balances[a.id] : null}
                rules={book.recurring.filter((r) => r.active && (r.from_account_id === a.id || r.to_account_id === a.id))}
                onMove={(step) => void reorder(a.id, step)}
                first={i === 0}
                last={i === active.length - 1}
              />
            </li>
          ))}
        </ul>
        {active.length < MAX_ACTIVE_ACCOUNTS ? (
          <NewAccount accounts={book.accounts} moneyTracking={moneyTracking} today={today} />
        ) : (
          <p className="m-0 text-sm text-muted">That’s {MAX_ACTIVE_ACCOUNTS} accounts, the most you can have. Archive one to add another.</p>
        )}
        {archived.length > 0 ? (
          <details className="flex flex-col gap-2">
            <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold">Archived ({archived.length})</summary>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {archived.map((a) => (
                <ArchivedRow key={a.id} account={a} canRestore={active.length < MAX_ACTIVE_ACCOUNTS} sortOrder={nextOrder} />
              ))}
            </ul>
          </details>
        ) : null}
      </Card>

      {moneyTracking ? <RecurringCard book={book} today={today} /> : null}

      <ExportCard book={book} balances={balances} />
    </>
  );
}

/** Your data as CSV files, built in the browser from what's already loaded. */
function ExportCard({ book, balances }: { book: ExpenseBook; balances: Record<string, number> }) {
  const hidden = useAmountsHidden();
  const files = [
    { name: "expenses.csv", label: "Expenses", build: () => expensesCsv(book) },
    { name: "money-moves.csv", label: "Deposits and transfers", build: () => movesCsv(book) },
    { name: "accounts.csv", label: "Accounts", build: () => accountsCsv(book, balances) },
  ];
  const download = (name: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
    const link = Object.assign(document.createElement("a"), { href: url, download: `the-portal-${name}` });
    document.body.append(link);
    link.click();
    link.remove();
    // Some browsers cancel the download if the URL goes away in the same tick.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  };
  return (
    <Card aria-labelledby="export-title" gap="gap-3">
      <h2 id="export-title" className="m-0 font-display text-xl font-bold">
        Your data
      </h2>
      <p className="m-0 text-sm text-muted">
        {hidden
          ? "Show amounts to download your data: the files have every amount in them."
          : "Download everything as CSV files that open in Excel or Google Sheets."}
      </p>
      <div className="flex flex-wrap gap-2">
        {files.map((f) => (
          <Button key={f.name} disabled={hidden} onClick={() => download(f.name, f.build())}>
            {f.label} (.csv)
          </Button>
        ))}
      </div>
    </Card>
  );
}

const toDraft = (a: Pick<Account, "name" | "color" | "initial_balance" | "balance_since">): AccountDraft => ({
  name: a.name,
  color: a.color.toUpperCase(),
  initial_balance: a.initial_balance ? groupThousands(a.initial_balance) : "",
  balance_since: a.balance_since,
});

/** Name, color and (with money tracking) starting balance: the fields both forms share. */
function AccountFields({
  idPrefix,
  draft,
  errors,
  moneyTracking,
  today,
  onChange,
}: {
  idPrefix: string;
  draft: AccountDraft;
  errors: AccountErrors;
  moneyTracking: boolean;
  today: ISODate;
  onChange: (next: AccountDraft) => void;
}) {
  const hidden = useAmountsHidden();
  const set = <K extends keyof AccountDraft>(key: K, value: AccountDraft[K]) => onChange({ ...draft, [key]: value });
  const id = (name: string) => `${idPrefix}-${name}`;
  return (
    <>
      <Field id={id("color")} label="Color" error={errors.color} className="w-[72px] shrink-0">
        <input
          id={id("color")}
          type="color"
          value={draft.color}
          onChange={(e) => set("color", e.target.value.toUpperCase())}
          className="h-11 w-full cursor-pointer rounded-[10px] border border-line-strong bg-surface p-1"
        />
      </Field>
      <Field id={id("name")} label="Name" error={errors.name} className="flex-[1_1_180px]">
        <TextInput
          id={id("name")}
          maxLength={40}
          placeholder="e.g. BDO"
          value={draft.name}
          onChange={(e) => set("name", e.target.value)}
          invalid={!!errors.name}
        />
      </Field>
      {moneyTracking ? (
        <>
          <Field
            id={id("balance")}
            label="Starting balance (₱)"
            error={errors.initial_balance}
            hint={hidden ? "Show amounts to edit." : undefined}
            className="flex-[1_1_150px]"
          >
            {/* Locked while amounts are hidden, like every input that shows money. */}
            <TextInput
              id={id("balance")}
              inputMode="decimal"
              placeholder="0"
              value={hidden ? MASK : draft.initial_balance}
              disabled={hidden}
              onChange={(e) => set("initial_balance", e.target.value)}
              invalid={!!errors.initial_balance}
              className="font-mono"
            />
          </Field>
          <Field id={id("since")} label="As of" error={errors.balance_since} className="flex-[1_1_150px]">
            <TextInput
              id={id("since")}
              type="date"
              max={today}
              value={draft.balance_since}
              disabled={hidden}
              onChange={(e) => set("balance_since", e.target.value)}
              invalid={!!errors.balance_since}
            />
          </Field>
        </>
      ) : null}
    </>
  );
}

function AccountRow({
  account,
  accounts,
  moneyTracking,
  today,
  canArchive,
  balance,
  rules,
  onMove,
  first,
  last,
}: {
  account: Account;
  accounts: Account[];
  moneyTracking: boolean;
  today: ISODate;
  canArchive: boolean;
  /** Its balance with money tracking on, else null. Archiving takes it out of the total. */
  balance: number | null;
  /** Active monthly rules that use this account: archiving pauses them. */
  rules: RecurringMove[];
  /** Moves this account one place up (-1) or down (1) in "Paid with". */
  onMove: (step: -1 | 1) => void;
  first: boolean;
  last: boolean;
}) {
  const toast = useToast();
  const saved = toDraft(account);
  const [draft, setDraft] = useState(saved);
  const [errors, setErrors] = useState<AccountErrors>({});
  const [busy, setBusy] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const dirty = (Object.keys(saved) as (keyof AccountDraft)[]).some((k) => saved[k] !== draft[k]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const { errors, value } = validateAccount(draft, accounts.filter((a) => a.id !== account.id), today);
    setErrors(errors);
    if (!value) return;
    setBusy(true);
    const ok = await updateAccount(account.id, value);
    setBusy(false);
    if (!ok) return toast("Couldn’t save that account. Try again.");
    setDraft(toDraft({ ...account, ...value }));
    toast(`Saved ${value.name}`);
  };

  const archive = async () => {
    if (balance !== null && Math.round(balance) !== 0 && !confirmArchive) return setConfirmArchive(true);
    setConfirmArchive(false);
    setBusy(true);
    const ok = await updateAccount(account.id, { archived: true });
    // Otherwise they'd keep posting into an account the total no longer shows.
    const paused = ok ? await Promise.all(rules.map((r) => setRecurringActive(r.id, false))) : [];
    setBusy(false);
    if (!ok) return toast("Couldn’t archive that account. Try again.");
    const note = rules.length ? ` Paused ${rules.length} monthly ${rules.length === 1 ? "rule" : "rules"} that used it.` : "";
    toast(`Archived ${account.name}. Old expenses keep its name.${note}${paused.includes(false) ? " Check Every month: a rule didn’t pause." : ""}`);
  };

  return (
    <form onSubmit={save} aria-label={account.name} className="flex flex-wrap items-end gap-3 rounded-[12px] bg-bg p-3" noValidate>
      <AccountFields idPrefix={`acc-${account.id}`} draft={draft} errors={errors} moneyTracking={moneyTracking} today={today} onChange={setDraft} />
      <div className="flex gap-2">
        <Button size="icon" onClick={() => onMove(-1)} disabled={first} aria-label={`Move ${account.name} up`} title="Move up">
          ↑
        </Button>
        <Button size="icon" onClick={() => onMove(1)} disabled={last} aria-label={`Move ${account.name} down`} title="Move down">
          ↓
        </Button>
        <Button type="submit" variant="primary" disabled={!dirty || busy}>
          Save
        </Button>
        <Button
          onClick={() => void archive()}
          disabled={!canArchive || busy}
          title={canArchive ? undefined : "Keep at least one account"}
          aria-label={`Archive ${account.name}`}
        >
          Archive
        </Button>
      </div>
      {balance !== null ? (
        <div className="w-full">
          <Checkbox
            label="Can go below zero (a credit card): no warning when it does"
            checked={account.allow_negative}
            disabled={busy}
            onChange={(e) =>
              void updateAccount(account.id, { allow_negative: e.target.checked }).then((ok) => {
                if (!ok) toast("Couldn’t save that. Try again.");
              })
            }
          />
        </div>
      ) : null}
      {confirmArchive ? (
        <div role="alert" className="flex w-full flex-wrap items-center gap-2 rounded-[10px] bg-warn-soft px-3 py-2 text-sm text-warn-ink">
          <span className="grow">
            {(balance ?? 0) < 0 ? `${account.name} owes ${peso(-(balance ?? 0))}.` : `${account.name} still has ${peso(balance ?? 0)}.`} Archiving
            takes it out of your total; move or settle it first if it’s real.
          </span>
          <Button size="sm" variant="danger-outline" onClick={() => void archive()} disabled={busy}>
            Archive anyway
          </Button>
          <Button size="sm" onClick={() => setConfirmArchive(false)}>
            Keep it
          </Button>
        </div>
      ) : null}
    </form>
  );
}

function NewAccount({ accounts, moneyTracking, today }: { accounts: Account[]; moneyTracking: boolean; today: ISODate }) {
  const toast = useToast();
  const empty = (count: number): AccountDraft => ({
    name: "",
    color: ACCOUNT_COLORS[count % ACCOUNT_COLORS.length],
    initial_balance: "",
    balance_since: today,
  });
  const [draft, setDraft] = useState(() => empty(accounts.length));
  const [errors, setErrors] = useState<AccountErrors>({});
  const [busy, setBusy] = useState(false);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const { errors, value } = validateAccount(draft, accounts, today);
    setErrors(errors);
    if (!value) return;
    setBusy(true);
    const created = await addAccount({
      ...value,
      sort_order: Math.max(0, ...accounts.map((a) => a.sort_order)) + 1,
      archived: false,
      allow_negative: false,
    });
    setBusy(false);
    if (!created) return toast("Couldn’t add that account. Try again.");
    toast(`Added ${created.name}`);
    setDraft(empty(accounts.length + 1));
  };

  return (
    <form onSubmit={add} aria-labelledby="new-account-title" className="flex flex-col gap-2 border-t border-line pt-4" noValidate>
      <h3 id="new-account-title" className="m-0 text-[15px] font-semibold">
        Add an account
      </h3>
      <div className="flex flex-wrap items-end gap-3">
        <AccountFields idPrefix="new-acc" draft={draft} errors={errors} moneyTracking={moneyTracking} today={today} onChange={setDraft} />
        <Button type="submit" variant="dark" disabled={busy}>
          + Add account
        </Button>
      </div>
    </form>
  );
}

/** `sortOrder`: a restored account goes to the end of the list. */
function ArchivedRow({ account, canRestore, sortOrder }: { account: Account; canRestore: boolean; sortOrder: number }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    setBusy(true);
    const ok = await updateAccount(account.id, { archived: false, sort_order: sortOrder });
    setBusy(false);
    toast(ok ? `Restored ${account.name}` : "Couldn’t restore that account. Try again.");
  };
  return (
    <li className="flex items-center justify-between gap-3 rounded-[12px] bg-bg px-3 py-2">
      <span className="flex min-w-0 items-center gap-2 text-sm">
        <Dot color={account.color} />
        <span className="truncate">{account.name}</span>
      </span>
      <Button size="sm" onClick={() => void restore()} disabled={busy || !canRestore} aria-label={`Restore ${account.name}`}>
        Restore
      </Button>
    </li>
  );
}

/** Monthly deposits and transfers: the database posts them on their day (and catches up when you next open the app). */
function RecurringCard({ book, today }: { book: ExpenseBook; today: ISODate }) {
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
    toast(ok ? (r.active ? "Paused" : "Resumed: it picks up from its next date") : "Couldn’t save that. Try again.");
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
                  {r.active ? `Next on ${mediumDate(r.next_on)}` : "Paused"}
                  {r.note ? ` · ${r.note}` : ""}
                </span>
              </div>
              <span className="flex gap-2">
                <Button size="sm" onClick={() => void toggle(r)} disabled={busy === r.id}>
                  {r.active ? "Pause" : "Resume"}
                </Button>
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
