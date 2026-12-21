-- Plan redesign: multi-source account distribution, last-month lookup, and subscriptions.
-- Backwards-compatible: keeps legacy single-source columns, monthly_limits, monthly_plans, and pulse_report intact.

alter table public.households
  add column distribution_source_ids uuid[] not null default '{}';

update public.households
  set distribution_source_ids = array[distribution_source_id]
  where distribution_source_id is not null;

grant update (distribution_source_ids) on public.households to authenticated;

create function public.check_distribution_sources()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  src_id uuid;
begin
  if new.distribution_source_ids is null then
    raise exception 'invalid distribution source' using errcode = '22023';
  end if;
  if cardinality(new.distribution_source_ids) > 0 then
    if exists (select 1 from unnest(new.distribution_source_ids) as x where x is null) then
      raise exception 'invalid distribution source' using errcode = '22023';
    end if;
    if cardinality(new.distribution_source_ids) <> (select count(distinct x) from unnest(new.distribution_source_ids) as x) then
      raise exception 'invalid distribution source' using errcode = '22023';
    end if;
    foreach src_id in array new.distribution_source_ids loop
      if not exists (
        select 1 from public.entities
        where id = src_id
          and household_id = new.id
          and kind = 'account'
          and not archived
      ) then
        raise exception 'invalid distribution source' using errcode = '22023';
      end if;
    end loop;
  end if;
  return new;
end;
$$;

create trigger households_distribution_sources
before insert or update of distribution_source_ids on public.households
for each row execute function public.check_distribution_sources();

alter table public.budget_distributions
  add column source_ids uuid[] not null default '{}',
  add column occurred_at date;

update public.budget_distributions
  set source_ids = array[source_id],
      occurred_at = (created_at at time zone 'UTC')::date
  where source_ids = '{}';

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 60),
  amount_kopecks bigint not null check (amount_kopecks between 1 and 9999999900),
  period text not null check (period in ('month', 'year')),
  active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now()
);

create index subscriptions_household_idx on public.subscriptions (household_id, position, created_at);

alter table public.subscriptions enable row level security;

create policy subscriptions_select on public.subscriptions
  for select to authenticated using (public.is_member(household_id));
create policy subscriptions_insert on public.subscriptions
  for insert to authenticated with check (public.is_member(household_id));
create policy subscriptions_update on public.subscriptions
  for update to authenticated using (public.is_member(household_id)) with check (public.is_member(household_id));
create policy subscriptions_delete on public.subscriptions
  for delete to authenticated using (public.is_member(household_id));

revoke all on public.subscriptions from anon;

alter publication supabase_realtime add table public.subscriptions;

create or replace function public.monthly_budget_state(p_month date)
returns jsonb
language sql stable
set search_path = ''
as $$
  with bounds as (
    select
      date_trunc('month', p_month)::date as cur_m,
      (date_trunc('month', p_month)::date - interval '1 month')::date as prev_m
  ),
  latest_dist_month as (
    select max(date_trunc('month', coalesce(d.occurred_at, (d.created_at at time zone 'UTC')::date))::date) as m
    from public.budget_distributions d, bounds b
    where date_trunc('month', coalesce(d.occurred_at, (d.created_at at time zone 'UTC')::date))::date < b.cur_m
  ),
  from_dists as (
    select kv.key as account_id, sum(kv.value::bigint)::bigint as amount
    from public.budget_distributions d
    join latest_dist_month l on l.m is not null
      and date_trunc('month', coalesce(d.occurred_at, (d.created_at at time zone 'UTC')::date))::date = l.m
    cross join lateral jsonb_each_text(d.allocations) as kv
    where kv.value ~ '^\d+$' and kv.value::bigint > 0
    group by kv.key
  ),
  from_tx as (
    select t.to_id::text as account_id, sum(t.amount_kopecks)::bigint as amount
    from public.transactions t
    join public.households h on h.id = t.household_id
    join public.entities dst on dst.id = t.to_id and dst.kind = 'account'
    cross join bounds b
    where not exists (select 1 from from_dists)
      and t.from_id = any(h.distribution_source_ids)
      and t.occurred_at >= b.prev_m
      and t.occurred_at < b.cur_m
    group by t.to_id
  ),
  last_alloc as (
    select account_id, amount from from_dists
    union all
    select account_id, amount from from_tx
  )
  select jsonb_build_object(
    'current_limits', coalesce((select jsonb_object_agg(e.id, (
      select l.amount_kopecks from public.monthly_limits l where l.entity_id = e.id and l.month <= p_month order by l.month desc limit 1
    )) from public.entities e where e.kind = 'expense' and exists (
      select 1 from public.monthly_limits l where l.entity_id = e.id and l.month <= p_month
    )), '{}'::jsonb),
    'next_limits', coalesce((select jsonb_object_agg(entity_id, amount_kopecks) from public.monthly_limits where month = (p_month + interval '1 month')::date), '{}'::jsonb),
    'saved_at', (select saved_at from public.monthly_plans where month = (p_month + interval '1 month')::date),
    'distribution', (select to_jsonb(d) from public.budget_distributions d where month = (p_month + interval '1 month')::date order by created_at desc, id desc limit 1),
    'last_allocations', coalesce((select jsonb_object_agg(account_id, amount) from last_alloc), '{}'::jsonb)
  );
$$;

create function public.distribute_multi_budget(
  p_id uuid,
  p_sources uuid[],
  p_allocations jsonb,
  p_date date
)
returns public.budget_distributions
language plpgsql
security definer
set search_path = ''
as $$
declare
  hid uuid;
  prior public.budget_distributions;
  result public.budget_distributions;
  src_count int;
  src_left bigint[];
  src_bal bigint;
  total_available bigint := 0;
  allocated bigint := 0;
  need bigint;
  take bigint;
  i int;
  item record;
begin
  if p_id is null or p_date is null or jsonb_typeof(p_allocations) is distinct from 'object'
     or p_sources is null or cardinality(p_sources) < 1 then
    raise exception 'invalid distribution' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_sources) as x where x is null) then
    raise exception 'invalid distribution source' using errcode = '22023';
  end if;
  src_count := cardinality(p_sources);
  if src_count <> (select count(distinct x) from unnest(p_sources) as x) then
    raise exception 'invalid distribution source' using errcode = '22023';
  end if;

  select household_id into hid from public.entities where id = p_sources[1];
  if hid is null or not public.is_member(hid) then
    raise exception 'not authorized' using errcode = '42501';
  end if;

  -- Serialize retries and simultaneous distributions in this household.
  perform id from public.households where id = hid for update;

  select * into prior from public.budget_distributions where id = p_id;
  if found then
    if prior.household_id <> hid or prior.source_ids <> p_sources or prior.allocations <> p_allocations then
      raise exception 'distribution request changed' using errcode = '22023';
    end if;
    return prior;
  end if;

  if abs(p_date - current_date) > 1 then
    raise exception 'invalid distribution date' using errcode = '22023';
  end if;

  perform id from public.entities where household_id = hid and kind = 'account' order by id for update;

  src_left := array_fill(0::bigint, array[src_count]);
  for i in 1..src_count loop
    if not exists (
      select 1 from public.entities
      where id = p_sources[i]
        and household_id = hid
        and kind = 'account'
        and not archived
    ) then
      raise exception 'invalid distribution source' using errcode = '22023';
    end if;
    select coalesce(sum(case when to_id = p_sources[i] then amount_kopecks else -amount_kopecks end), 0)
      into src_bal
      from public.transactions
      where from_id = p_sources[i] or to_id = p_sources[i];
    src_left[i] := greatest(src_bal, 0);
    total_available := total_available + src_left[i];
  end loop;

  for item in select key, value from jsonb_each_text(p_allocations) loop
    if item.value is null or item.value !~ '^\d+$' or item.value::numeric > 9999999900 then
      raise exception 'invalid allocation amount' using errcode = '22023';
    end if;
    if item.key::uuid = any(p_sources) or not exists (
      select 1 from public.entities
      where id = item.key::uuid
        and household_id = hid
        and kind = 'account'
        and not archived
    ) then
      raise exception 'invalid allocation account' using errcode = '22023';
    end if;
    allocated := allocated + item.value::bigint;
  end loop;

  if allocated <= 0 then
    raise exception 'invalid allocation amount' using errcode = '22023';
  end if;
  if allocated > total_available then
    raise exception 'insufficient source balance' using errcode = '22023';
  end if;

  insert into public.budget_distributions(id, household_id, month, source_id, source_ids, allocations, available_kopecks, occurred_at)
    values (p_id, hid, date_trunc('month', p_date)::date, p_sources[1], p_sources, p_allocations, total_available, p_date)
    returning * into result;

  for item in
    select key::uuid as target_id, value::bigint as amount
    from jsonb_each_text(p_allocations)
    where value::bigint > 0
    order by key
  loop
    need := item.amount;
    for i in 1..src_count loop
      exit when need <= 0;
      continue when src_left[i] <= 0;
      take := least(need, src_left[i]);
      insert into public.transactions (household_id, from_id, to_id, amount_kopecks, occurred_at)
        values (hid, p_sources[i], item.target_id, take, p_date);
      src_left[i] := src_left[i] - take;
      need := need - take;
    end loop;
  end loop;

  return result;
end;
$$;

revoke execute on function public.distribute_multi_budget(uuid, uuid[], jsonb, date) from public, anon;
grant execute on function public.distribute_multi_budget(uuid, uuid[], jsonb, date) to authenticated;
