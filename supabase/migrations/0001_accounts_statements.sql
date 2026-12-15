-- Wave 0: accounts and statements.
-- Additive-only forever (binding rule 4). Money columns are bigint integer pence (rule 1).
-- Every table: id, owner_id (defaults to the signed-in user), created_at, plus owner-only RLS.

create table public.accounts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  name text not null,
  institution text not null check (institution in ('investec', 'amex', 'other')),
  kind text not null check (kind in ('current', 'credit_card', 'savings')),
  -- Only the last 4 digits are ever stored (binding rule 5). NULL = unknown.
  mask_last4 text check (mask_last4 ~ '^[0-9]{4}$'),
  currency text not null default 'GBP',
  archived boolean not null default false
);

create table public.statements (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  account_id uuid not null references public.accounts (id),
  period_start date,
  period_end date,
  opening_balance_pence bigint,
  -- As PRINTED on the statement.
  closing_balance_pence bigint,
  -- opening + sum(transactions), computed by the importer. Must equal the printed closing to post (rule 3).
  computed_closing_pence bigint,
  status text not null default 'uploaded'
    check (status in ('uploaded', 'parsed', 'reconciled', 'failed', 'approved', 'posted', 'rejected')),
  storage_path text,
  file_sha256 text not null,
  source_format text check (source_format in ('investec_pdf', 'amex_csv', 'amex_pdf')),
  parser_version text,
  failure_reason text,
  approved_at timestamptz,
  posted_at timestamptz,
  unique (owner_id, file_sha256)
);
create index statements_account_idx on public.statements (account_id, period_end);

-- RLS: owner-only, all commands, authenticated role only.
do $$
declare t text;
begin
  foreach t in array array['accounts', 'statements'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid())', t || '_owner_all', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end
$$;
