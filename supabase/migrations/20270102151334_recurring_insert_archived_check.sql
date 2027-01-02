-- A new rule can't use an archived account either (only resuming was refused before).
create or replace function private.schedule_recurring_move()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'Asia/Manila')::date;
begin
  if (tg_op = 'INSERT' and new.active) or (tg_op = 'UPDATE' and new.active and not old.active) then
    if exists (
      select 1 from public.accounts a
      where a.user_id = new.user_id and a.archived and a.id in (new.from_account_id, new.to_account_id)
    ) then
      raise exception 'restore the account before using it in a monthly rule' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'INSERT' then
    new.next_on := private.first_recurrence(today, new.day_of_month);
  elsif new.active and not old.active then
    new.next_on := greatest(old.next_on, private.first_recurrence(today, new.day_of_month));
  end if;
  return new;
end;
$$;
