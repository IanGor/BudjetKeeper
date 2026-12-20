-- Pulse reports: optional primary account per expense category + 6-month aggregated report RPC.

alter table public.entities
  add column default_account_id uuid references public.entities (id) on delete set null;

create function public.check_entity_default_account()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.default_account_id is not null then
    if new.kind <> 'expense' then
      raise exception 'only expense categories can have a default account' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.entities
      where id = new.default_account_id
        and household_id = new.household_id
        and kind = 'account'
    ) then
      raise exception 'default account must belong to this household' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

create trigger entities_default_account
before insert or update of default_account_id on public.entities
for each row execute function public.check_entity_default_account();

create function public.pulse_report(p_month date, p_months integer default 6)
returns jsonb
language sql stable
set search_path = ''
as $$
  with bounds as (
    select
      date_trunc('month', p_month)::date as end_m,
      (date_trunc('month', p_month)::date - make_interval(months => least(greatest(coalesce(p_months, 6), 1), 24) - 1))::date as start_m,
      (date_trunc('month', p_month)::date + interval '1 month')::date as next_m
  ),
  month_list as (
    select generate_series(b.start_m, b.end_m, interval '1 month')::date as m
    from bounds b
  ),
  spending_rows as (
    select
      to_char(date_trunc('month', t.occurred_at)::date, 'YYYY-MM-DD') as month,
      t.to_id as category_id,
      t.from_id as account_id,
      sum(t.amount_kopecks)::bigint as amount_kopecks
    from public.transactions t
    join public.entities f on f.id = t.from_id and f.kind = 'account'
    join public.entities c on c.id = t.to_id and c.kind = 'expense'
    cross join bounds b
    where t.occurred_at >= b.start_m
      and t.occurred_at < b.next_m
    group by 1, 2, 3
  ),
  earliest as (
    select to_char(min(date_trunc('month', t.occurred_at)::date), 'YYYY-MM-DD') as earliest_month
    from public.transactions t
    join public.entities f on f.id = t.from_id and f.kind = 'account'
    join public.entities c on c.id = t.to_id and c.kind = 'expense'
  ),
  month_plans as (
    select
      to_char(ml.m, 'YYYY-MM-DD') as month_key,
      coalesce((
        select jsonb_object_agg(
          e.id,
          case
            when exists (select 1 from public.monthly_limits l where l.entity_id = e.id and l.month <= ml.m)
              then (select l.amount_kopecks from public.monthly_limits l where l.entity_id = e.id and l.month <= ml.m order by l.month desc limit 1)
            else e.plan_kopecks
          end
        )
        from public.entities e
        where e.kind = 'expense'
      ), '{}'::jsonb) as limits
    from month_list ml
  )
  select jsonb_build_object(
    'months', coalesce((select jsonb_agg(to_char(m, 'YYYY-MM-DD') order by m) from month_list), '[]'::jsonb),
    'earliest_month', (select earliest_month from earliest),
    'spending', coalesce((
      select jsonb_agg(jsonb_build_object(
        'month', sr.month,
        'category_id', sr.category_id,
        'account_id', sr.account_id,
        'amount_kopecks', sr.amount_kopecks
      ) order by sr.month, sr.category_id, sr.account_id)
      from spending_rows sr
    ), '[]'::jsonb),
    'plans', coalesce((select jsonb_object_agg(mp.month_key, mp.limits) from month_plans mp), '{}'::jsonb)
  );
$$;

revoke execute on function public.pulse_report(date, integer) from public, anon;
grant execute on function public.pulse_report(date, integer) to authenticated;
