-- Recurring deposits and transfers (e.g. salary into BDO every 15th), and
-- accounts that may go below zero (credit cards). A rule's due moves are
-- posted into money_moves by post_due_recurring_moves(): the Money page calls
-- it when it loads, and the weekly digest cron calls it for each person.
-- next_on is always set by the database (insert and resume), never the client.

alter table public.accounts add column allow_negative boolean not null default false;

create table public.recurring_moves (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  from_account_id uuid, -- null = money coming in (a deposit)
  to_account_id uuid, -- null = money going out
  amount numeric(12, 2) not null check (amount > 0),
  -- 29–31 fall on the last day of shorter months.
  day_of_month int not null check (day_of_month between 1 and 31),
  note text not null default '' check (char_length(note) <= 200),
  next_on date not null default ((now() at time zone 'Asia/Manila')::date)
    check (next_on between date '2000-01-01' and date '2200-12-31'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (user_id, from_account_id) references public.accounts (user_id, id),
  foreign key (user_id, to_account_id) references public.accounts (user_id, id),
  check (from_account_id is not null or to_account_id is not null),
  check (from_account_id is distinct from to_account_id)
);

create index recurring_moves_user_idx on public.recurring_moves (user_id, next_on);
create index recurring_moves_from_idx on public.recurring_moves (user_id, from_account_id);
create index recurring_moves_to_idx on public.recurring_moves (user_id, to_account_id);

alter table public.recurring_moves enable row level security;
revoke all on table public.recurring_moves from anon, authenticated;
grant select, insert, delete on table public.recurring_moves to authenticated;
grant update (active) on table public.recurring_moves to authenticated;
grant select, insert, update, delete on table public.recurring_moves to service_role;

create policy "Owner manages their recurring moves"
  on public.recurring_moves for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- ---------- date math (mirrored in src/lib/money.ts, tested there) ----------

-- `day` in the month that starts on `month_start`, clamped to that month's last day.
create function private.day_in_month(month_start date, day int)
returns date
language sql
immutable
set search_path = ''
as $$
  select month_start + (least(day, extract(day from (month_start::timestamp + interval '1 month' - interval '1 day'))::int) - 1);
$$;

-- The occurrence in the month after `after`'s month.
create function private.next_recurrence(after date, day int)
returns date
language sql
immutable
set search_path = ''
as $$
  select private.day_in_month((date_trunc('month', after::timestamp) + interval '1 month')::date, day);
$$;

-- The first occurrence on or after `d`.
create function private.first_recurrence(d date, day int)
returns date
language sql
immutable
set search_path = ''
as $$
  select case
    when private.day_in_month(date_trunc('month', d::timestamp)::date, day) >= d
      then private.day_in_month(date_trunc('month', d::timestamp)::date, day)
    else private.next_recurrence(d, day)
  end;
$$;

revoke execute on function private.day_in_month(date, int), private.next_recurrence(date, int), private.first_recurrence(date, int)
  from public, anon, authenticated;

-- ---------- next_on: set on insert, and on resume ----------

-- A new rule starts at its first occurrence from today. Resuming a paused
-- rule skips the paused months instead of back-posting them.
create function private.schedule_recurring_move()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'Asia/Manila')::date;
begin
  if tg_op = 'INSERT' then
    new.next_on := private.first_recurrence(today, new.day_of_month);
  elsif new.active and not old.active then
    new.next_on := greatest(old.next_on, private.first_recurrence(today, new.day_of_month));
  end if;
  return new;
end;
$$;

revoke execute on function private.schedule_recurring_move() from public, anon, authenticated;

create trigger recurring_moves_schedule
  before insert or update of active on public.recurring_moves
  for each row execute function private.schedule_recurring_move();

-- ---------- posting ----------

-- Posts every due occurrence up to today (Manila) for one person and moves
-- each rule's next_on past today. Returns how many moves it posted.
-- SECURITY DEFINER so it can use the private date functions and set next_on
-- (users can only change `active`); it only touches p_user's rows, and a
-- signed-in caller may only pass their own id. The row lock means two tabs
-- loading at once can't post the same occurrence twice.
create function public.post_due_recurring_moves(p_user uuid default auth.uid())
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'Asia/Manila')::date;
  posted int := 0;
  r public.recurring_moves;
  due date;
  guard int;
begin
  if p_user is null or (auth.uid() is not null and p_user <> auth.uid()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  for r in
    select * from public.recurring_moves
    where user_id = p_user and active and next_on <= today
    order by next_on
    for update
  loop
    due := r.next_on;
    guard := 0;
    -- At most 24 catch-up posts per rule (two years of monthly ones).
    while due <= today and guard < 24 loop
      insert into public.money_moves (user_id, from_account_id, to_account_id, amount, moved_on, note)
      values (p_user, r.from_account_id, r.to_account_id, r.amount, due, r.note);
      posted := posted + 1;
      guard := guard + 1;
      due := private.next_recurrence(due, r.day_of_month);
    end loop;
    if due <= today then
      due := private.first_recurrence(today + 1, r.day_of_month);
    end if;
    update public.recurring_moves set next_on = due where id = r.id;
  end loop;

  return posted;
end;
$$;

revoke execute on function public.post_due_recurring_moves(uuid) from public, anon;
grant execute on function public.post_due_recurring_moves(uuid) to authenticated, service_role;
