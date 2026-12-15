-- Wave 0: subscriptions, insights, tags, agent proposals, audit, settings.

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  merchant text not null,
  account_id uuid references public.accounts (id),
  cadence text not null default 'unknown' check (cadence in ('monthly', 'annual', 'weekly', 'quarterly', 'unknown')),
  last_amount_pence bigint,
  first_seen_on date,
  last_seen_on date,
  status text not null default 'active'
    check (status in ('active', 'cancel_requested', 'cancelled', 'stopped', 'ignored')),
  cancel_requested_on date,
  cancel_steps text
);

create table public.subscription_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  subscription_id uuid not null references public.subscriptions (id),
  kind text not null check (kind in
    ('detected', 'price_rise', 'duplicate', 'new', 'cancel_requested', 'charge_seen_after_cancel', 'confirmed_stopped')),
  transaction_id uuid references public.transactions (id),
  detail jsonb not null default '{}'::jsonb
);
create index subscription_events_sub_idx on public.subscription_events (subscription_id);

create table public.insights (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  kind text not null,
  title text not null,
  body text,
  annual_saving_pence bigint,
  -- Transaction ids / cycle ids the figure is derived from.
  evidence jsonb not null default '{}'::jsonb,
  computed_at timestamptz not null default now(),
  dismissed_at timestamptz
);

create table public.tags (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  name text not null,
  colour text,
  unique (owner_id, name)
);

create table public.transaction_tags (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  transaction_id uuid not null references public.transactions (id),
  tag_id uuid not null references public.tags (id),
  unique (transaction_id, tag_id)
);
create index transaction_tags_tag_idx on public.transaction_tags (tag_id);

create table public.agent_proposals (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  rationale text,
  evidence jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'applied')),
  decided_at timestamptz
);

-- Append-only audit trail: no UPDATE or DELETE policy and no UPDATE/DELETE grant.
create table public.import_audit (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  statement_id uuid references public.statements (id),
  event text not null,
  detail jsonb not null default '{}'::jsonb
);
create index import_audit_statement_idx on public.import_audit (statement_id);

create table public.app_settings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  key text not null,
  value jsonb not null,
  unique (owner_id, key)
);

-- RLS: owner-only, all commands, authenticated role only.
do $$
declare t text;
begin
  foreach t in array array['subscriptions', 'subscription_events', 'insights', 'tags', 'transaction_tags', 'agent_proposals', 'app_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid())', t || '_owner_all', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end
$$;

-- import_audit: read and append only.
alter table public.import_audit enable row level security;
create policy import_audit_owner_select on public.import_audit
  for select to authenticated using (owner_id = auth.uid());
create policy import_audit_owner_insert on public.import_audit
  for insert to authenticated with check (owner_id = auth.uid());
grant select, insert on public.import_audit to authenticated;
