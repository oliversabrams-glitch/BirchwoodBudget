-- Wave 0: cycle settings, budgets, pots, loans.

create table public.cycle_settings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  start_day int not null default 24 check (start_day between 1 and 28),
  -- The current setting is the row with the latest effective_from.
  effective_from date not null
);

create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  category_id uuid not null references public.categories (id),
  -- 'YYYY-MM' of the cycle's end month. NULL on a 'year_plan' row.
  cycle_id text check (cycle_id ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  amount_pence bigint not null,
  kind text not null check (kind in ('cycle', 'year_plan')),
  -- A year_plan row (cycle_id null) is the default per-cycle plan for the category; 'cycle' rows override it.
  check ((kind = 'year_plan' and cycle_id is null) or (kind = 'cycle' and cycle_id is not null)),
  unique nulls not distinct (owner_id, category_id, kind, cycle_id)
);

create table public.pots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  name text not null,
  target_pence bigint not null check (target_pence >= 0),
  due_on date not null,
  saved_pence_opening bigint not null default 0,
  category_id uuid references public.categories (id),
  archived boolean not null default false,
  covered_note text
);

create table public.pot_contributions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  pot_id uuid not null references public.pots (id),
  cycle_id text not null check (cycle_id ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  amount_pence bigint not null,
  transaction_id uuid references public.transactions (id)
);
create index pot_contributions_pot_idx on public.pot_contributions (pot_id, cycle_id);

create table public.loans (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  name text not null,
  lender text,
  opening_balance_pence bigint not null,
  balance_pence bigint not null,
  balance_as_of date not null,
  payment_pence bigint not null,
  payment_day int check (payment_day between 1 and 31),
  -- Annual rate in basis points. NULL = unknown (never guess, rule 2).
  annual_rate_bp int check (annual_rate_bp >= 0),
  category_id uuid references public.categories (id)
);

create table public.loan_payments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  loan_id uuid not null references public.loans (id),
  paid_on date not null,
  amount_pence bigint not null,
  transaction_id uuid references public.transactions (id)
);
create index loan_payments_loan_idx on public.loan_payments (loan_id, paid_on);

-- RLS: owner-only, all commands, authenticated role only.
do $$
declare t text;
begin
  foreach t in array array['cycle_settings', 'budgets', 'pots', 'pot_contributions', 'loans', 'loan_payments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid())', t || '_owner_all', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end
$$;
