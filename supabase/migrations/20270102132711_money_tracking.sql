-- Money tracking (docs/superpowers/specs/2027-01-02-money-tracking-design.md).
-- Each user's accounts (wallets, banks, cards) replace the fixed payment
-- methods. Users who turn on profiles.money_tracking also give accounts an
-- opening balance and log money_moves: deposits (no from account) and
-- transfers between their accounts. Balances are computed in the app
-- (src/lib/money.ts).
--
-- Every reference to an account is a composite (user_id, account) foreign
-- key, so a row can only point at its own user's accounts.

-- ---------- accounts ----------

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40 and name = btrim(name)),
  color text not null check (color ~ '^#[0-9A-Fa-f]{6}$'),
  -- The balance at the start of balance_since; may be negative (a credit card).
  initial_balance numeric(12, 2) not null default 0,
  balance_since date not null default ((now() at time zone 'Asia/Manila')::date),
  sort_order int not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, id)
);

create unique index accounts_user_name_key on public.accounts (user_id, lower(name));

create trigger accounts_set_updated_at
  before update on public.accounts
  for each row execute function private.set_updated_at();

insert into public.accounts (user_id, name, color, sort_order)
select s.user_id, a.name, a.color, a.sort_order
from public.expense_settings s
cross join (values ('GCash', '#2F5BFF', 1), ('Card', '#9B4DCA', 2), ('Cash', '#2E9E5B', 3), ('Bank', '#E0661F', 4))
  as a (name, color, sort_order);

-- ---------- expenses.payment_method → account_id ----------

alter table public.expenses add column account_id uuid;

update public.expenses e
set account_id = a.id
from public.accounts a
where a.user_id = e.user_id and lower(a.name) = e.payment_method;

alter table public.expenses
  alter column account_id set not null,
  add constraint expenses_account_fkey foreign key (user_id, account_id) references public.accounts (user_id, id),
  drop column payment_method;

create index expenses_account_idx on public.expenses (user_id, account_id);

-- ---------- expense_settings.default_payment_method → default_account_id ----------

alter table public.expense_settings add column default_account_id uuid;

update public.expense_settings s
set default_account_id = a.id
from public.accounts a
where a.user_id = s.user_id and lower(a.name) = s.default_payment_method;

alter table public.expense_settings
  add constraint expense_settings_default_account_fkey foreign key (user_id, default_account_id)
    references public.accounts (user_id, id) on delete set null (default_account_id),
  drop column default_payment_method;

create index expense_settings_default_account_idx on public.expense_settings (user_id, default_account_id);

-- ---------- money_moves ----------

create table public.money_moves (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  from_account_id uuid, -- null = money coming in (a deposit)
  to_account_id uuid not null,
  amount numeric(12, 2) not null check (amount > 0),
  moved_on date not null default ((now() at time zone 'Asia/Manila')::date),
  note text not null default '' check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  foreign key (user_id, from_account_id) references public.accounts (user_id, id),
  foreign key (user_id, to_account_id) references public.accounts (user_id, id),
  check (from_account_id is distinct from to_account_id)
);

create index money_moves_user_date_idx on public.money_moves (user_id, moved_on);
create index money_moves_from_idx on public.money_moves (user_id, from_account_id);
create index money_moves_to_idx on public.money_moves (user_id, to_account_id);

-- ---------- profiles.money_tracking ----------

alter table public.profiles add column money_tracking boolean not null default false;
grant update (money_tracking) on table public.profiles to authenticated;

-- ---------- row-level security ----------

alter table public.accounts enable row level security;
alter table public.money_moves enable row level security;

revoke all on table public.accounts, public.money_moves from anon, authenticated;
-- No delete: accounts are archived, so old expenses keep their label.
grant select, insert, update on table public.accounts to authenticated;
-- No update: a wrong move is deleted and logged again.
grant select, insert, delete on table public.money_moves to authenticated;
grant select, insert, update, delete on table public.accounts, public.money_moves to service_role;

create policy "Owner manages their accounts"
  on public.accounts for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Owner manages their money moves"
  on public.money_moves for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- ---------- save_expense_settings: default account ----------

drop function public.save_expense_settings(numeric, text, int, int, boolean, boolean, boolean, jsonb);

create function public.save_expense_settings(
  p_monthly_budget numeric,
  p_default_account_id uuid,
  p_alert_threshold_pct int,
  p_cycle_start_day int,
  p_ai_insights_enabled boolean,
  p_include_in_digest boolean,
  p_rollover_enabled boolean,
  -- {"food": 7000, ...}; a missing key = no limit for that category
  p_category_budgets jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  this_month date := date_trunc('month', now() at time zone 'Asia/Manila')::date;
begin
  if uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  update public.expense_settings set
    monthly_budget = p_monthly_budget,
    default_account_id = p_default_account_id,
    alert_threshold_pct = p_alert_threshold_pct,
    cycle_start_day = p_cycle_start_day,
    ai_insights_enabled = p_ai_insights_enabled,
    include_in_digest = p_include_in_digest,
    rollover_enabled = p_rollover_enabled
  where user_id = uid;
  if not found then
    raise exception 'expense settings missing' using errcode = 'P0002';
  end if;

  update public.categories c
  set monthly_budget = (p_category_budgets ->> c.slug)::numeric
  where c.user_id = uid;

  insert into public.budget_history (user_id, effective_month, monthly_budget, category_budgets)
  values (uid, this_month, p_monthly_budget, p_category_budgets)
  on conflict (user_id, effective_month) do update set
    monthly_budget = excluded.monthly_budget,
    category_budgets = excluded.category_budgets;
end;
$$;

revoke execute on function public.save_expense_settings(numeric, uuid, int, int, boolean, boolean, boolean, jsonb)
  from public, anon;
grant execute on function public.save_expense_settings(numeric, uuid, int, int, boolean, boolean, boolean, jsonb)
  to authenticated;

-- ---------- sign-up: seed accounts ----------

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  this_month date := date_trunc('month', now() at time zone 'Asia/Manila')::date;
  invite public.invites;
  gcash uuid;
begin
  -- The form sends the code as user metadata. Raising here rolls back the
  -- auth.users insert, so a refused sign-up leaves no account behind.
  select * into invite
  from public.invites i
  where i.email = lower(new.email)
    and i.used_at is null
    and i.code = upper(trim(coalesce(new.raw_user_meta_data ->> 'invite_code', '')))
  for update;
  if not found then
    raise exception 'sign-up needs a matching, unused invite' using errcode = '42501';
  end if;

  update public.invites set used_at = now() where email = invite.email;

  insert into public.profiles (user_id, display_name, tools)
  values (
    new.id,
    -- display only, never used for authorization
    left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', ''), 80),
    invite.tools
  );

  insert into public.accounts (user_id, name, color, sort_order) values
    (new.id, 'Card', '#9B4DCA', 2),
    (new.id, 'Cash', '#2E9E5B', 3),
    (new.id, 'Bank', '#E0661F', 4);
  insert into public.accounts (user_id, name, color, sort_order)
  values (new.id, 'GCash', '#2F5BFF', 1)
  returning id into gcash;

  insert into public.expense_settings (user_id, default_account_id) values (new.id, gcash);

  insert into public.categories (user_id, slug, label, color, is_fixed, monthly_budget, sort_order) values
    (new.id, 'food',      'Food',            '#2F5BFF', false, 7000,  1),
    (new.id, 'transport', 'Transport',       '#E0661F', false, 3500,  2),
    (new.id, 'living',    'Living expenses', '#111418', true,  12000, 3),
    (new.id, 'gifts',     'Gifts',           '#9B4DCA', false, 2000,  4),
    (new.id, 'shopping',  'Shopping',        '#F2A774', false, 2000,  5),
    (new.id, 'subs',      'Subscriptions',   '#7C8594', true,  2000,  6),
    (new.id, 'leisure',   'Leisure',         '#9DB0FF', false, 2000,  7),
    (new.id, 'other',     'Other',           '#C9CED6', false, 1000,  8);

  insert into public.budget_history (user_id, effective_month, monthly_budget, category_budgets)
  values (
    new.id, this_month, 25000,
    '{"food":7000,"transport":3500,"living":12000,"gifts":2000,"shopping":2000,"subs":2000,"leisure":2000,"other":1000}'
  );

  return new;
end;
$$;

revoke execute on function private.handle_new_user() from public, anon, authenticated;
