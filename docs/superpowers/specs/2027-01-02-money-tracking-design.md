# Money tracking and custom accounts

Date: 2027-01-02. Approved in chat.

## Goal

Every user gets their own list of accounts (wallets, banks, cards) that replaces the
fixed GCash / Card / Cash / Bank payment methods. Users who turn on **money tracking**
also give each account an opening balance, add money to accounts and move money
between them, and the Expenses page becomes a Money page that shows balances.
Each user opts in on a new Settings page; everyone else keeps plain expense tracking.

## Data (migration `money_tracking`)

- `accounts`: `id`, `user_id`, `name` (1–40 chars, unique per user, case-insensitive),
  `color` (`#RRGGBB`), `initial_balance numeric(12,2)` (may be negative, e.g. a credit
  card), `balance_since date` (the Manila date the opening balance is from),
  `sort_order`, `archived`, timestamps. `unique (user_id, id)` for composite FKs.
  Seeded for every existing user and by `handle_new_user`: GCash, Card, Cash, Bank.
- `expenses.payment_method` → `account_id uuid not null`, FK `(user_id, account_id)`
  → `accounts (user_id, id)`. The production DB has no expenses; the migration still
  maps any rows by name.
- `expense_settings.default_payment_method` → `default_account_id uuid` (nullable),
  FK `(user_id, default_account_id)` with `on delete set null (default_account_id)`.
  `save_expense_settings` takes `p_default_account_id uuid`.
- `money_moves`: `id`, `user_id`, `from_account_id uuid null` (null = a deposit),
  `to_account_id uuid not null`, `amount > 0`, `moved_on date`, `note` (0–200),
  `created_at`. Both account columns use the composite FK; `from <> to`. Users may
  select / insert / delete, not update.
- `profiles.money_tracking boolean not null default false`, added to the columns
  users may update.
- Accounts are archived, never deleted (FKs restrict delete; no delete grant).
- RLS on both new tables: owner only. Revoke from anon/authenticated before granting.

## Balance math (`src/lib/money.ts`, tested)

`balance = initial_balance + moves in − moves out − expenses`, counting only rows
dated on or after the account's `balance_since`. Total = sum of unarchived
accounts' balances.

## UI

- **Settings page `/settings`** (sidebar link): money tracking switch; accounts list
  with add / rename / color / archive; with money tracking on, each account also has
  an initial balance and "as of" date. Inputs with amounts lock while "Hide amounts"
  is on. Users without the expenses tool see a short note instead.
- **Paid with** everywhere (manual form, quick add, edit drawer, budget settings
  default, expense table, payment split) lists the user's unarchived accounts and
  uses each account's color. Archived accounts still label old rows.
- **Quick add**: the client sends account names (no balances) with the note; Gemini
  gets them as an enum, the rule parser matches them as words. The answer carries
  the account name; the page maps it to the account id.
- **Money mode** (`profiles.money_tracking`): page title and sidebar label "Money";
  a panel on top with total balance, a card per account, Add money and Transfer
  forms, and the selected month's moves with delete.
- Demo mode: store v4 adds accounts + moves and maps old payment methods to the
  seeded accounts.

## Out of scope

Editing moves (delete and re-add), reordering accounts, balances in the weekly
digest, balance adjustments.

## Verification

`npm test` (money math, parser, AI validators), `tsc`, `next build`, Supabase
advisors, regenerated `database.types.ts`, a browser pass in demo mode, review.
