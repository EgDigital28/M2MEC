-- Payment confirmations are sent from an Ancillary deposit row on the Deposits
-- page and can be sent more than once. Each send is recorded against its
-- deposit, so the row shows when it was last confirmed and its full history.
create table if not exists public.deposit_confirmation_sends (
  id uuid primary key default gen_random_uuid(),
  deposit_id uuid not null references public.capital_deposits (id) on delete cascade,
  recipients text[] not null check (cardinality(recipients) > 0),
  attachment text,
  sent_by uuid references public.profiles (id) on delete set null,
  sent_at timestamptz not null default now()
);

create index if not exists deposit_confirmation_sends_deposit_idx
  on public.deposit_confirmation_sends (deposit_id, sent_at desc);

alter table public.deposit_confirmation_sends enable row level security;

drop policy if exists "Admins manage deposit confirmation sends" on public.deposit_confirmation_sends;
create policy "Admins manage deposit confirmation sends"
  on public.deposit_confirmation_sends
  for all
  using (public.is_admin())
  with check (public.is_admin());
