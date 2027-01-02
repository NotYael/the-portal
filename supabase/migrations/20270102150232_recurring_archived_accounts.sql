-- Monthly rules never pay into (or out of) an archived account: archiving an
-- account pauses its rules in the same statement, a rule can't be resumed
-- while one of its accounts is archived, and the posting function skips such
-- rules anyway (e.g. an account archived by the service role).

create function private.pause_rules_of_archived_account()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.recurring_moves
  set active = false
  where user_id = new.user_id and active and (from_account_id = new.id or to_account_id = new.id);
  return new;
end;
$$;

revoke execute on function private.pause_rules_of_archived_account() from public, anon, authenticated;

create trigger accounts_pause_rules_when_archived
  after update of archived on public.accounts
  for each row when (new.archived and not old.archived)
  execute function private.pause_rules_of_archived_account();

-- Resume: refuse while an account is archived; otherwise skip the paused months.
create or replace function private.schedule_recurring_move()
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
    if exists (
      select 1 from public.accounts a
      where a.user_id = new.user_id and a.archived and a.id in (new.from_account_id, new.to_account_id)
    ) then
      raise exception 'restore the account before resuming this rule' using errcode = '23514';
    end if;
    new.next_on := greatest(old.next_on, private.first_recurrence(today, new.day_of_month));
  end if;
  return new;
end;
$$;

create or replace function public.post_due_recurring_moves(p_user uuid default auth.uid())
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
    select m.* from public.recurring_moves m
    where m.user_id = p_user and m.active and m.next_on <= today
      and not exists (
        select 1 from public.accounts a
        where a.user_id = p_user and a.archived and a.id in (m.from_account_id, m.to_account_id)
      )
    order by m.next_on
    for update of m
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
