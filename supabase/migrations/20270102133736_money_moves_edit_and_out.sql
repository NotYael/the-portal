-- Money moves can be edited, and can take money out of an account without
-- an expense (a balance correction): to_account_id null = money out,
-- from_account_id null = money in, both set = a transfer.

alter table public.money_moves
  alter column to_account_id drop not null,
  add constraint money_moves_has_account check (from_account_id is not null or to_account_id is not null);

comment on column public.money_moves.to_account_id is 'null = money out of from_account_id (e.g. a balance correction)';

-- RLS already limits rows to the owner; the composite FKs keep both accounts theirs.
grant update (from_account_id, to_account_id, amount, moved_on, note) on table public.money_moves to authenticated;
