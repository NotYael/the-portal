-- The sign-up trigger compares invites.code with the typed code uppercased
-- and trimmed, so a code typed by hand in the Table Editor must already be
-- in that form, and long enough not to be guessed.
alter table public.invites
  add constraint invites_code_format check (code = upper(trim(code)) and char_length(code) between 8 and 40);
