-- Invited users. Sign-up is open in Supabase Auth, but the sign-up trigger
-- refuses every email without an unused invite whose code matches, so only
-- people the owner adds to `invites` can register. Each invite says which
-- tools the person gets; profiles.tools keeps that list after sign-up.
--
-- Tools: home, expenses, goals, jobs, journal, reminders, digest (the sidebar
-- pages, src/lib/access.ts). The owner keeps all of them (column default).

create table public.invites (
  email text primary key check (email = lower(email) and char_length(email) between 3 and 254),
  tools text[] not null check (
    cardinality(tools) > 0
    and tools <@ array['home', 'expenses', 'goals', 'jobs', 'journal', 'reminders', 'digest']
  ),
  -- Give this to the person with the /signup link. 48 random bits (a v4 uuid's first 12 hex digits).
  code text not null default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  note text not null default '' check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  used_at timestamptz
);

-- Owner-only: managed from the Supabase dashboard (Table Editor). RLS is on
-- with no policies, so the Data API can't read or write it with any user key.
alter table public.invites enable row level security;
revoke all on table public.invites from anon, authenticated;
grant select, insert, update, delete on table public.invites to service_role;

-- ---------- profiles.tools ----------

alter table public.profiles
  add column tools text[] not null
    default array['home', 'expenses', 'goals', 'jobs', 'journal', 'reminders', 'digest']
    check (
      cardinality(tools) > 0
      and tools <@ array['home', 'expenses', 'goals', 'jobs', 'journal', 'reminders', 'digest']
    );

-- Users may still change their name and journal setting, but never their own tools.
revoke update on table public.profiles from authenticated;
grant update (display_name, journal_ai_summary_enabled) on table public.profiles to authenticated;

-- ---------- sign-up: invite check + seed ----------

create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  this_month date := date_trunc('month', now() at time zone 'Asia/Manila')::date;
  invite public.invites;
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

  insert into public.expense_settings (user_id) values (new.id);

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
