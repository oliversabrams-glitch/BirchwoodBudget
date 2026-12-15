# Architecture

Next.js 16 (App Router, TypeScript strict, `src/`), pnpm, Supabase (Postgres, Auth, Storage) on Vercel. Tests and demo mode run the
same migrations on PGlite (Postgres in WASM). Money is integer pence everywhere (binding rule 1).

## Folders

| Path | What lives there |
|---|---|
| `src/app/` | Routes only. `(app)/` is the signed-in shell (`layout.tsx`); each `page.tsx` just renders a feature screen. `login/`, `auth/`, `not-configured/` are public. |
| `src/features/<name>/` | One folder per lane/screen: `<Name>Screen.tsx`, `api.ts` (the cross-lane contract), plus the lane's own code. A lane edits only its own folder. |
| `src/components/ui/` | Design system (Card, Button, Badge, Chip/ChipGroup, Table, ProgressBar, Ring, StackedColumns, Tabs, Money, EmptyState, UnknownValue, ScreenHeader). `src/components/shell/` is the app frame. |
| `src/styles/` | `tokens.css` is the only place colours/radii/shadows live. `tokens.ts` mirrors it for SVG. |
| `src/lib/money.ts`, `cycles.ts` | Pence and cycle maths. Pure, fully tested. |
| `src/lib/db/` | `Db` interface, PGlite and postgres.js implementations, `getDb()`. |
| `src/lib/data/` | Core repositories (accounts, categories, transactions, settings, cycle, statements). Parameterised SQL, camelCase rows. |
| `src/lib/demo/` | Demo seed (`seed.ts`, `sample.ts`) and per-lane seed extensions in `seeds/`. |
| `src/lib/supabase/` | `server.ts`, `client.ts`, `middleware.ts` (session refresh + route protection). `src/proxy.ts` is Next 16's name for middleware. |
| `supabase/migrations/` | Numbered SQL, additive only. |
| `src/test/` | `db.ts` (`createTestDb`, `asUser`, `createUser`), `factories.ts`, guard tests. |

**Styling decision:** CSS modules per component, plus global tokens in `tokens.css` and a few utility classes in `globals.css`
(`.muted`, `.stack`, `.row-wrap`). No Tailwind. Fonts (Inter body, Space Grotesk headings/numbers) come from `next/font/google`.

## Data access

Every query goes through the `Db` interface (`query`, `one`, `maybeOne`, `tx`) with `$1, $2` parameters. Never build SQL from user input.

- Postgres `bigint` comes back as a JS `number` (a safe integer, else it throws), `date` as `'YYYY-MM-DD'`, `timestamptz` as an ISO string.
  `numeric` (e.g. `sum()`) comes back as a string: cast `sum(...)::bigint`.
- JSON parameters: pass a JSON string or an object with `$n::jsonb`; both drivers behave the same.
- **Production:** `postgres.ts` (postgres.js, `prepare: false` for the Supabase transaction pooler). Each request runs in ONE
  transaction with `set local role authenticated` and `request.jwt.claims` set to the signed-in user, so RLS applies exactly as
  through Supabase. `getDb()` returns this, bound to the current user.
- **Tests and demo:** `pglite.ts`. `createMigratedPglite()` installs a Supabase shim (`auth.users`, `auth.uid()`, roles
  `anon`/`authenticated`; see `shim.ts`, deliberately not a migration) and then applies every migration.
- **RLS in tests:** PGlite's default user is a superuser and bypasses RLS. Use `asUser(db, userId)`: it runs every call as
  `authenticated` with that user's claims. `createTestDb()` itself is the superuser handle (for setup).
- Every table has `id`, `owner_id default auth.uid()`, `created_at` and an owner-only RLS policy. In repositories, rely on the default
  `owner_id` and a user-bound `Db`; in seeds, set `owner_id` explicitly.
- `src/test/factories.ts` has `makeAccount/makeStatement/makeCategory/makeTransaction` for fixtures (all synthetic).

## Auth

Supabase Auth with email + password (`@supabase/ssr`). Accounts are created in Supabase; there is no sign-up page.
`src/proxy.ts` -> `lib/supabase/middleware.ts` refreshes the session and redirects everything except `/login` and `/auth/*`
to `/login`. `(app)/layout.tsx` re-checks and calls `redirect('/login')`. If the Supabase/database environment is missing, the proxy
rewrites every route to `/not-configured` (a plain message, no crash).

## Demo mode

`DEMO_MODE=1` (`pnpm demo`, or `DEMO_MODE=1 pnpm start`): no Supabase calls at all; the proxy lets everything through;
`getDb()` returns one process-wide PGlite, migrated and seeded once, bound to a fixed demo user. "Today" is fixed at
`2026-12-10` (`todayIso()` returns it in demo mode) so the sample data and the UI always agree. Every screen shows an amber
"Sample data" badge. All seeded figures come from the design mock-up, with fictional merchants; seeded statements have
`parser_version = 'demo-seed'` and transactions have the note "Sample data (demo seed)".

## How a lane adds things

- **Migration:** add `supabase/migrations/<block>_<name>.sql` in your block (A 0100-0199, B 0200, C 0300, D 0400, E 0500, F 0600, G 0700,
  H 0800, migration tooling 0900). Additive only: no DROP, RENAME, `ALTER ... TYPE`, TRUNCATE or DELETE (`src/test/migrations-additive.test.ts`
  fails the build). New tables copy the pattern in `0001`: `id`, `owner_id default auth.uid()`, `created_at`, RLS enabled, owner policy, grant to `authenticated`.
  Never edit an applied migration (`pnpm db:migrate` refuses a changed file). Apply with `DATABASE_URL=... pnpm db:migrate`.
  Add your tables to the RLS loop test if you want them covered (`src/test/schema.test.ts` asserts every public table is listed).
- **Route:** add `src/app/(app)/<route>/page.tsx` that renders `src/features/<feature>/<Name>Screen.tsx`. Server components fetch with
  `const db = await getDb()` (from `@/lib/db`, server only).
- **Cross-lane contract:** import from `src/features/<other>/api.ts`. Replace the body of your own `api.ts`; do not change signatures.
- **Seed:** put demo data in your own `src/lib/demo/seeds/<letter>.ts` (`export async function seed(db, userId)`). It runs after the
  core seed and must be synthetic, deterministic, labelled as sample, and reconcile with the core data. Add tests.
- **Setting:** add an entry to `SETTINGS` in `src/lib/data/settings.ts` (default + validator); the Settings screen picks it up.
- **Server actions** that change data must go through an approved proposal when the agent is involved (rule 7).

## Cycles

A cycle runs from `startDay` of one month to `startDay - 1` of the next and is named by the month it ends in (`CycleId = 'YYYY-MM'`).
`cycleOf(date, startDay)`, `cycleById`, `addCycles`, `cyclesBetween`, `lastNCycles` are pure. The start day setting lives in
`cycle_settings` (latest `effective_from` wins; history is never edited). Changing it re-cuts ALL history with the new day: cycle
membership is always computed from the current start day.

## Commands

`pnpm dev | build | start | typecheck | lint | test | db:migrate | demo`. Run dev servers in the background only (binding rule 8).
