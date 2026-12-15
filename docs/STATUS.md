# Status

_Last updated: 2026-12-15, after 6 of 8 Wave 1 lanes were merged._

| Lane | Scope | Branch | State | Review notes |
|---|---|---|---|---|
| 0 | Foundation | deleted | **merged** `cd2e77d` | Auto-discovered RLS test; RLS on the migrations table; contract fixes |
| G | Home | deleted | **merged** `217e8ca` | Clean. Follow-ups done on `rebuild`: `oneOffId` for planning; empty pots/loans = £0 |
| M | Migration tooling | deleted | **merged** `322410c` | Clean. The transactions tab produces rule proposals only, never ledger rows |
| B | Categorisation | deleted | **merged** `85448ee` | Clean. The only statement-token matches are 2 generic seed brands |
| C | Spending + Query | deleted | **merged** `747b164` | Clean |
| E | One-offs + Loans | deleted | **merged** `369f8cf` | Integration fix to Home fixtures in the merge; FK owner-check gap recorded |
| F | Subscriptions + Insights | deleted | **merged** `7af4e72` | Rework 1: fixed-bucket exclusion replaced by an Ignore action |
| D | Budget | `lane/d-budget` | in rework (round 1) | Single-cycle rollover to match the mock-up; coverage from Lane E's real contracts |
| A | Import | `lane/a-import` | building | |
| H | Agent (Wave 2) | n/a | not started | Starts after A and D merge |

## Gate on `rebuild` (after Lanes G, M, B, C, E, F and the coordinator follow-ups)
```
pnpm typecheck  -> clean
pnpm lint       -> eslint . --max-warnings 0, clean
pnpm test       -> Test Files 38 passed (38) / Tests 410 passed (410)
pnpm build      -> success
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
