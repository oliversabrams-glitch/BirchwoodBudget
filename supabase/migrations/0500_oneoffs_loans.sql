-- Lane E: one-offs without a pot, "plan the cycle around it" records, and archiving for loans. Additive only.

-- A one-off that has no pot behind it yet (e.g. a car service). Pots remain in `pots`.
create table public.oneoff_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  name text not null,
  amount_pence bigint not null check (amount_pence >= 0),
  due_on date not null,
  archived boolean not null default false
);

-- "Plan the cycle around it" (spec A.7): the flexible budget of ONE cycle absorbs the shortfall. One row per
-- (one-off, cycle); the plan never carries over to another cycle.
create table public.oneoff_plans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  pot_id uuid references public.pots (id),
  item_id uuid references public.oneoff_items (id),
  cycle_id text not null check (cycle_id ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  shortfall_pence bigint not null check (shortfall_pence >= 0),
  planned_at timestamptz not null default now(),
  check ((pot_id is not null and item_id is null) or (pot_id is null and item_id is not null))
);
create unique index oneoff_plans_pot_cycle_uq on public.oneoff_plans (owner_id, pot_id, cycle_id) where pot_id is not null;
create unique index oneoff_plans_item_cycle_uq on public.oneoff_plans (owner_id, item_id, cycle_id) where item_id is not null;

alter table public.loans add column archived boolean not null default false;

do $$
declare t text;
begin
  foreach t in array array['oneoff_items', 'oneoff_plans'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid())', t || '_owner_all', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end
$$;
