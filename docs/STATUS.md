# Status

_Last updated: 2026-12-15. All of Wave 1 has merged. Wave 2 (Lane H, the agent) is building._

| Lane | Scope | Branch | State | Review notes |
|---|---|---|---|---|
| 0 | Foundation | deleted | **merged** `cd2e77d` | Auto-discovered RLS test; RLS on the migrations table; contract fixes |
| G | Home | deleted | **merged** `217e8ca` | Clean. Follow-ups done on `rebuild`: `oneOffId` for planning; empty pots/loans = £0 |
| M | Migration tooling | deleted | **merged** `322410c` | Clean. The transactions tab produces rule proposals only, never ledger rows |
| B | Categorisation | deleted | **merged** `85448ee` | Clean. The only statement-token matches are 2 generic seed brands |
| C | Spending + Query | deleted | **merged** `747b164` | Clean |
| E | One-offs + Loans | deleted | **merged** `369f8cf` | Integration fix to Home fixtures in the merge; FK owner-check gap recorded |
| F | Subscriptions + Insights | deleted | **merged** `7af4e72` | Rework 1: fixed-bucket exclusion replaced by an Ignore action |
| D | Budget | deleted | **merged** `de88bd9` | Rework 1: single-cycle rollover to match the mock-up; coverage from Lane E's real contracts |
| A | Import | deleted | **merged** `a16a529` | Rebased by the coordinator. Rework 1: discarding staged lines removes their dependent rows |
| H | Agent (Wave 2) | `lane/h-agent` | building | |

Coordinator commits after the lanes:
- `d196502`: RUNBOOK, the "Create the default categories" button, migration doc wording.
- `8feb00c`: Import lists statements newest period first, with readable dates.
- `c87c918`: phone layout. On Query, Amount sits next to Description; Query and Budget show readable dates.

## Gate on `rebuild` (at `c87c918`)
```
pnpm typecheck  -> clean
pnpm lint       -> eslint . --max-warnings 0, clean
pnpm test       -> Test Files 50 passed (50) / Tests 513 passed (513)
pnpm build      -> success
```

## Investec reconciliation (re-run by the coordinator against the real PDFs, outside the repo)
Only the permitted fields are recorded. File names are replaced by ordinals here.

| Statement | Transactions | Opening matches | Closing matches | Difference (pence) |
|---|---|---|---|---|
| 1 | 9 | yes | yes | 0 |
| 2 | 8 | yes | yes | 0 |
| 3 | 6 | yes | yes | 0 |
| 4 | 7 | yes | yes | 0 |
| 5 | 6 | yes | yes | 0 |

Result: 5 of 5 reconcile; 36 transactions in total.

## DEMO_MODE check (before Lane H)
- `pnpm demo` was run in the background.
- All 11 routes returned HTTP 200 with the Sample data badge and no server log errors.
- At 390px and 1360px: no horizontal page overflow and no console errors on any route.
- Known at 390px: wide tables (the Budget fixed table, the Import statements list, the Query table) scroll sideways inside their own card.

## Decisions
See `docs/DECISIONS.md`.

## UNVERIFIED
- **Amex CSV format:** no real export has been supplied. The parser uses an explicit column mapping and a header check.
- **Investec card-transaction sections:** none of the five real statements has one. A card section is accepted only if it reconciles to its own printed total; otherwise it fails as `card_section_layout_unverified`.
- **Supabase Storage bucket migration (0005):** skipped under PGlite, so its policies have never run.
- **Login and sign-out against real Supabase Auth:** not tested (no Birchwood project in this session).
- **postgres.js driver:** tested against PGlite over the wire protocol, not against Supabase itself.

## Oli must supply
- Make the repo private (it is public; `main` still holds the real statements).
- See `docs/RUNBOOK.md` for the full go-live list.
