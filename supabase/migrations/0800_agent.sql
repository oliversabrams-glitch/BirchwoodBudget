-- Lane H: agent (Birch). Additive only. Proposals already live in agent_proposals (0004).

-- One row per Ask: the question, the tool calls made, and what verification said. No raw statement text is ever stored.
create table public.agent_asks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  question text not null,
  tool_calls jsonb not null default '[]'::jsonb,
  outcome text not null check (outcome in ('answered', 'refused', 'truncated', 'no_answer', 'error', 'not_configured')),
  answer text,
  verification jsonb not null default '[]'::jsonb
);

-- Monthly close recap: computed facts (deterministic), the prose shown, and the evidence ids.
create table public.agent_recaps (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  cycle_id text not null check (cycle_id ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  statement_id uuid references public.statements (id),
  facts jsonb not null default '{}'::jsonb,
  prose text not null,
  source text not null check (source in ('template', 'model')),
  evidence jsonb not null default '{}'::jsonb,
  sample boolean not null default false
);
create index agent_recaps_cycle_idx on public.agent_recaps (owner_id, cycle_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['agent_asks', 'agent_recaps'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid())', t || '_owner_all', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end
$$;
