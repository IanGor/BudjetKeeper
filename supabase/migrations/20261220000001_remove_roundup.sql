-- Remove round-ups feature completely while keeping historical round-up rows as ordinary transfers
-- so account balances remain intact.

drop trigger if exists transactions_roundup_enabled on public.transactions;
drop function if exists public.check_roundup_enabled();
drop index if exists public.transactions_roundup_of;
alter table public.transactions drop column if exists roundup_of;

drop trigger if exists households_roundup_account on public.households;
drop function if exists public.check_roundup_account();
alter table public.households
  drop column if exists roundup_account_id,
  drop column if exists roundup_step,
  drop column if exists roundup_skip_from,
  drop column if exists roundup_skip_to,
  drop column if exists roundup_enabled;
