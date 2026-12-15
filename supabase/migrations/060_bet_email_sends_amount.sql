-- The dollar amount a payment reminder or past due notice asked for, shown
-- beside its type in the ledger's send history. Null for every other email and
-- for reminders sent before this column existed.
alter table public.bet_email_sends
  add column if not exists amount numeric(12, 2) check (amount > 0);
