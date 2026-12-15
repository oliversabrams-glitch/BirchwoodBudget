# Status

_Last updated: 2026-12-15. All lanes merged. Not deployed: no Birchwood Supabase or Vercel project exists yet (see
`docs/RUNBOOK.md`)._

**Tag `rebuild-v0.1.0`:** created locally as an annotated tag on commit `2db181a` (the final gated code and docs).
Pushing it was refused by this session's GitHub access (HTTP 403 on tag refs; branch pushes work). It is not on the
remote. Oli can create it on GitHub (Releases, then "Draft a new release", tag `rebuild-v0.1.0`, target commit `2db181a`).

| Lane | Scope | State | Review notes |
|---|---|---|---|
| 0 | Foundation | **merged** `cd2e77d` | Auto-discovered RLS test; RLS on the migrations table; contract fixes |
| G | Home | **merged** `217e8ca` | Clean. Follow-ups: `oneOffId` for planning; empty pots/loans = £0 |
| M | Migration tooling (built, not run) | **merged** `322410c` | Clean. The transactions tab produces rule proposals only |
| B | Categorisation | **merged** `85448ee` | Clean |
| C | Spending + Query | **merged** `747b164` | Clean |
| E | One-offs + Loans | **merged** `369f8cf` | Integration fix to Home fixtures in the merge; FK owner-check gap recorded |
| F | Subscriptions + Insights | **merged** `7af4e72` | Rework 1: fixed-bucket exclusion replaced by an Ignore action |
| D | Budget | **merged** `de88bd9` | Rework 1: single-cycle rollover to match the mock-up |
| A | Import | **merged** `a16a529` | Coordinator rebase. Rework 1: discarding staged lines removes their dependent rows |
| H | Agent "Birch" (Wave 2) | **merged** `9b60d07` | Clean on first review. Dependency conflict with A resolved in the merge |

Nothing is parked. All lane branches and worktrees are deleted.

Coordinator commits: `d196502` (RUNBOOK, default-categories button), `8feb00c` (Import list order and dates),
`c87c918` (phone layout on Query and Budget), `df254d4` (close recap wired into import approval), plus docs.

## Gate on `rebuild` (final)
```
pnpm typecheck  -> clean
pnpm lint       -> eslint . --max-warnings 0, clean
pnpm test       -> Test Files 56 passed (56) / Tests 563 passed (563)
pnpm build      -> success
```

## Investec reconciliation (run by the coordinator against the real PDFs, outside the repo)
Only the permitted fields are recorded. File names are replaced by ordinals.

| Statement | Transactions | Opening matches | Closing matches | Difference (pence) |
|---|---|---|---|---|
| 1 | 9 | yes | yes | 0 |
| 2 | 8 | yes | yes | 0 |
| 3 | 6 | yes | yes | 0 |
| 4 | 7 | yes | yes | 0 |
| 5 | 6 | yes | yes | 0 |

Result: 5 of 5 reconcile to the penny. 36 transactions in total.

## DEMO_MODE check (final build)
- `next dev` with `DEMO_MODE=1` ran in the background with a log file, and was stopped afterwards.
- All 11 routes returned HTTP 200 with the Sample data badge: `/`, `/import`, `/spending`, `/budget`, `/pots`,
  `/loans`, `/subscriptions`, `/insights`, `/query`, `/categories`, `/settings`.
- The server log had no error lines.
- `POST /api/agent/ask` returned `not_configured`, and no external call was made.
- Playwright at 390px and 1360px, all 11 routes: no horizontal page overflow and no browser console errors.

## No real statement data on `rebuild`: how it was checked
- `rebuild` is an orphan branch. It shares no history with `main`, which still holds the real statements.
- Every blob in the history of `rebuild` (359 blobs, 20 commits at the time of the scan) and every commit message was
  scanned against three private lists kept outside the repo:
  - 32 phrases and tokens taken from the real statement descriptions;
  - the account last-4 candidates;
  - 17 personal keywords from the old board.
- Results:
  - PDF paths ever committed: 0.
  - Blobs starting `%PDF`: 0. Binary blobs: 0.
  - Last-4 hits: 0.
  - Commit-message hits: 0 on all three lists.
- The remaining hits were classified:
  - A substring inside `pnpm-lock.yaml`.
  - The word "claim" (Supabase's JWT claim).
  - Generic bank vocabulary in the categorisation seed rules ported from the old board.
  - One line in `DECISIONS.md` naming a payment-processor keyword from the old board's rules. It has been reworded.
- None of these is statement data.

## `main`
Before and after the run: `4d745ec173a125424725faa596292d32397f71f3 Add files via upload` (checked with
`git ls-remote`). Untouched.

## UNVERIFIED
- **Amex CSV format:** no real export has been supplied. The parser uses an explicit column mapping and a header check.
- **Investec card-transaction sections:** none of the five real statements has one. A card section is accepted only
  if it reconciles to its own printed total; otherwise the statement fails as `card_section_layout_unverified`.
- **Supabase Storage bucket migration (0005):** skipped under PGlite, so its policies have never run.
- **Login and sign-out against real Supabase Auth:** not tested (no Birchwood project in this session).
- **postgres.js driver:** tested against PGlite over the wire protocol, not against Supabase itself.
- **Birch against the real Anthropic API:** never called (no key here). The tool loop, verification and stop-reason
  handling are tested with a fake client only.
- **Migration scripts against the old Google Sheet export:** built and unit-tested, never run on real data.

## Known, not fixed
- Foreign keys do not check that a referenced row has the same owner (see DECISIONS). Single household, RLS holds.
- At 390px the Query table needs a small sideways scroll to show the whole amount column.

## Oli must supply (details in `docs/RUNBOOK.md`)
1. **Make the GitHub repo private.** It is public, and `main` still holds the real statements.
2. A Supabase project (London region) and its connection strings, entered as environment variables.
3. A Vercel project linked to the `rebuild` branch, with the same environment variables.
4. An Anthropic API key and the model name (`ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`) to switch Birch on.
5. One real Amex CSV export, to confirm the column mapping.
6. An Investec statement that has a card-transaction section, if one exists, to verify that layout.
7. The decision on cutover to `main`. This run never touched `main`.
