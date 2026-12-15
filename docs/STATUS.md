# Status

_Last updated: 2026-12-15, after the Wave 0 merge and the Wave 1 launch._

| Lane | Scope | Branch | State | Review notes |
|---|---|---|---|---|
| 0 | Foundation | (deleted after merge) | **merged** `cd2e77d` | Gate green. Review changes: auto-discovered RLS test (lanes no longer edit a shared table list); RLS on the migrations tracking table. Follow-up contract fix: nullable one-off shortfall plus the `planCycleAroundWarning` stub. |
| A | Import | `lane/a-import` | building | |
| B | Categorisation | `lane/b-categorise` | building | |
| C | Spending + Query | `lane/c-spending` | building | |
| D | Budget | `lane/d-budget` | building | |
| E | One-offs + Loans | `lane/e-pots-loans` | building | |
| F | Subscriptions + Insights | `lane/f-subs-insights` | building | |
| G | Home | `lane/g-home` | building | |
| M | Migration tooling (Section 4) | `lane/m-migration` | building | |
| H | Agent (Wave 2) | n/a | not started | Starts after Wave 1 is merged |

## Gate on `rebuild` (after the Wave 0 merge)
```
pnpm typecheck  -> tsc --noEmit (clean)
pnpm lint       -> eslint . --max-warnings 0 (clean)
pnpm test       -> Test Files 14 passed (14) / Tests 175 passed (175)
pnpm build      -> success; all routes dynamic
```

## Decisions
See `docs/DECISIONS.md`.

## UNVERIFIED
- **Amex CSV format:** no real export has been supplied. The parser uses an explicit column mapping and a header check.
- **Investec card-transaction sections:** none of the five real statements has one.
- **Supabase Storage bucket migration (0005):** skipped under PGlite, so its policies have never run.
- **Login and sign-out against real Supabase Auth:** not tested (no Birchwood project in this session).
- **postgres.js driver:** tested against PGlite over the wire protocol, not against Supabase itself.

## Oli must supply
- Make the repo private (it is public; `main` still holds the real statements).
