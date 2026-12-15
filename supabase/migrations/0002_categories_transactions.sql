-- Wave 0: categories, transactions, rules, history, review queue.

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  name text not null,
  parent_id uuid references public.categories (id),
  bucket text not null check (bucket in ('fixed', 'non_monthly', 'flexible', 'income', 'transfer')),
  sort_order int not null default 0,
  archived boolean not null default false,
  unique nulls not distinct (owner_id, parent_id, name)
);

-- Two levels at most: a sub-category cannot have children, and a category with children cannot become one.
create function public.categories_enforce_two_levels() returns trigger
language plpgsql as $$
declare p record;
begin
  if new.parent_id is not null then
    if new.parent_id = new.id then
      raise exception 'A category cannot be its own parent';
    end if;
    select parent_id, owner_id into p from public.categories where id = new.parent_id;
    if not found then
      raise exception 'Parent category not found';
    end if;
    if p.parent_id is not null then
      raise exception 'Categories are limited to two levels (category > sub-category)';
    end if;
    if p.owner_id <> new.owner_id then
      raise exception 'Parent category belongs to a different owner';
    end if;
    if exists (select 1 from public.categories c where c.parent_id = new.id) then
      raise exception 'Categories are limited to two levels (this category already has sub-categories)';
    end if;
  end if;
  return new;
end
$$;

create trigger categories_two_levels
  before insert or update of parent_id on public.categories
  for each row execute function public.categories_enforce_two_levels();

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  statement_id uuid not null references public.statements (id),
  account_id uuid not null references public.accounts (id),
  posted_on date not null,
  transaction_on date,
  raw_description text not null,
  merchant text,
  -- Signed integer pence: negative = money out.
  amount_pence bigint not null,
  running_balance_pence bigint,
  category_id uuid references public.categories (id),
  subcategory_id uuid references public.categories (id),
  is_transfer boolean not null default false,
  transfer_pair_id uuid,
  source_line_no int,
  status text not null default 'staged' check (status in ('staged', 'posted')),
  note text
);
create index transactions_owner_posted_idx on public.transactions (owner_id, posted_on);
create index transactions_category_idx on public.transactions (category_id);
create index transactions_statement_idx on public.transactions (statement_id);
create index transactions_account_idx on public.transactions (account_id, posted_on);
create index transactions_transfer_pair_idx on public.transactions (transfer_pair_id) where transfer_pair_id is not null;

create table public.category_rules (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  pattern text not null,
  match_type text not null check (match_type in ('contains', 'word', 'regex', 'exact')),
  field text not null default 'description' check (field in ('description', 'merchant')),
  category_id uuid not null references public.categories (id),
  subcategory_id uuid references public.categories (id),
  -- Lower runs earlier.
  priority int not null default 100,
  source text not null check (source in ('seed', 'learned', 'agent')),
  active boolean not null default true
);

create table public.category_history (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  transaction_id uuid not null references public.transactions (id),
  from_category_id uuid references public.categories (id),
  from_subcategory_id uuid references public.categories (id),
  to_category_id uuid references public.categories (id),
  to_subcategory_id uuid references public.categories (id),
  changed_by text not null check (changed_by in ('user', 'rule', 'agent')),
  rule_id uuid references public.category_rules (id)
);
create index category_history_txn_idx on public.category_history (transaction_id);

create table public.review_queue (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  transaction_id uuid not null references public.transactions (id),
  reason text not null,
  suggested_category_id uuid references public.categories (id),
  suggested_subcategory_id uuid references public.categories (id),
  resolved_at timestamptz
);
create index review_queue_open_idx on public.review_queue (owner_id) where resolved_at is null;

-- RLS: owner-only, all commands, authenticated role only.
do $$
declare t text;
begin
  foreach t in array array['categories', 'transactions', 'category_rules', 'category_history', 'review_queue'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid())', t || '_owner_all', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end
$$;
