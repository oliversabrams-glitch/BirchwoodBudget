# Decisions log

Taken by the coordinator without check-in, per the build prompt. Newest at the bottom.

## Recon (Section 0)

### Gate 0: repo visibility
- `gh api repos/oliversabrams-glitch/BirchwoodBudget --jq .visibility` returned `public` (2026-12-15).
- Gate 0 stopped the run. Oli then instructed in session: "you can build it whilst its public" / "but make sure it is
  a branch". Building proceeds on the orphan `rebuild` branch. **Open:** the repo is still public, and `main` still
  carries the five real statement PDFs publicly. Making it private is Oli's action (Settings → General → Danger
  Zone → Change visibility).

### `main` before the run
- `git log -1 main` = `4d745ec173a125424725faa596292d32397f71f3 Add files via upload`.

### Old board (`index.html` on `main`, read from `../birchwood-old`)
- **`parseInvestecStatement(text)`** works on pdf.js text items joined with `\n`:
  1. **Drops everything from the first `Card Transactions for` onward** (`text.slice(0, indexOf(...))`), so card
     sections were never imported. The new parser must include them (spec A.2).
  2. Splits into trimmed, non-empty lines. A transaction starts at a date line, in either `dd.mm.yyyy` (old
     layout) or `d MMM yyyy` (layout from mid-2026). An immediately following second date line (transaction
     date) is skipped.
  3. Collects description lines until the next date or amount line, skipping header and footer noise
     (`Investec Bank plc`, `Prudential`, `Page `, `Posting date`, `Balance brought`, `Balance as at`, `Total`,
     `Transaction date`, `Transaction details`, `Money out`, `Money in`, `Balance`, `Important information`).
     Strips `~~…` tokens.
  4. Amounts match `^[\d,]+\.\d{2}(CR|DR)?$`. `DR` = negative balance.
  5. `BROUGHT FORWARD` / `CARRIED FORWARD` rows set the running balance only.
  6. Direction comes from the running balance (balance went up = money in). With no balance on the row it falls
     back to a keyword heuristic (`FASTER PAYMENT|PAYROLL|INTERNAL TRANSFER FROM|…`) or a `CR` suffix.
     **That fallback is a guess and is not carried over** (Binding rule 2): an undetermined direction fails the
     reconciliation gate.
  7. Uses `parseFloat` (floats). **Not carried over**: the new parser is integer pence end to end.
  8. Never checks against the printed closing balance. **New:** per-statement reconciliation gate.
- **17 keyword category rules** (`CAT_RULES`, first match wins, case-insensitive substring), as category → keyword count:
  Income 5, Nanny 2, Mortgage 4, Utilities 2, Council Tax 2, Insurance 4, Pets 4, Telecoms 2, Transport 2,
  Education 6, Groceries 6, Shopping 2, Dining 4, Subscriptions 9, Transfers 3, Fees 1, Entertainment 4.
  Unmatched = `Other`.
- **Decision (seed rules):** the 17 rules carry over as seed rules, keeping all 17 categories and their order as
  priority. Keywords that name **individual people, employers or payroll payers, Oli's own name, children's
  schools, nursery or religious institutions, the local council, or small local businesses** are personal data
  derived from his statements. They are **left out of the repo** (Binding rule 5). The retained generic keywords
  (national brands and generic words such as PAYROLL, NANNY, NURSERY, COUNCIL TAX, INTERNAL TRANSFER,
  ACCOUNT FEE) are listed in `src/lib/categorise/seed-rules.ts`. Oli re-adds the personal ones through the app
  (corrections become learned rules), or from a git-ignored local seed file (see RUNBOOK). `ORM` (Mortgage) is
  kept, but matched on word boundaries: as a bare substring it would hit "FORM", "PLATFORM" and so on.
  One payment-processor keyword is not seeded: a processor serves many merchants, so mapping it to one category is a guess.
- Old categories list (`ALL_CATEGORIES`) seeds the top-level categories. Sub-categories start empty (none exist
  in the old data, so none are invented).

### Statement PDFs (structure only, no data recorded)
- All five extract as real text with `pdftotext` (not scans). 1–2 pages each.
- Each has exactly one `Posting date` / `Money out` / `Money in` / `Balance` header and one brought-forward and one
  carried-forward balance row. Balances can carry a `DR` suffix.
- **None of the five contains a `Card Transactions for` section.** Card-section parsing is therefore built and
  tested on synthetic fixtures modelled on the old parser's knowledge only, and is **UNVERIFIED against real
  statements**.

### Mock-up (`docs/design/mockup.dc.html`) — screens and interactions
- **Shell:** top row with a "Sample data, not your figures" badge, an "imported to" date badge, and an agent panel
  toggle. Evergreen sidebar nav (9 items with icons). Content area. Agent panel on the right. Phone: stacks.
- **Home:** hero ring (% of budget spent, last closed cycle); under/over; safe-to-spend next cycle; into pots;
  loans left; one-off warning card (actions: "Plan the cycle around it" → done state, "See pots"); bucket bars;
  12-cycle trend (→ Spending); top savings pointers (→ Insights); coming up.
- **Import:** 4 steps. (0) upload; (1) reconcile (opening + transactions = closing, per statement); (2) review queue,
  with an accept action per item; (3) posted (→ Home, or import another).
- **Spending:** filter chips (all buckets or one category); 12-cycle stacked column chart with clickable columns;
  selected-cycle breakdown vs 12-cycle average, with rows that expand to sub-categories; cycle × category heat
  grid (wide table, scrolls on phone).
- **Insights:** pointer cards, each with a per-year figure and a link to its evidence; running total.
- **Budget:** Cycle / Year toggle. Cycle = three bucket tables (budget / actual / left). Year = headline tiles,
  next-12-cycles chart, plan-by-category table vs last 12 actual.
- **One-offs (Pots):** pots with target, due date, per-cycle amount; watch list.
- **Loans:** loan cards; what-if options (pick a payment change → new payoff).
- **Subscriptions:** list with flags; "Cancel this" → cancel-requested state, with a prepared draft shown.
- **Query:** filter chips (account / category etc.), ledger table, total that follows the filter.
- **Agent panel:** "Needs you" items with links to Pots / Budget / Subscriptions; approve-rule proposal; Ask, with
  suggested questions → an answer with sources.

### Services available in this session (nothing created)
- **Supabase for Birchwood: not available.** The session env holds `NEXT_PUBLIC_SUPABASE_URL` and keys for project
  `bkrr…`, which is unreachable from here (proxy: connect_unreachable). Its identity could not be confirmed, so it is
  not used. The proxy-connected host `chgl…supabase.co` is the Masterboard / kinetico-crm database (clinic tables);
  per the data-safety rules, it is **never written to**.
- **Vercel for Birchwood:** a Vercel MCP connector exists. A Birchwood project was not confirmed, and none will be
  created. Section 5 stops at the runbook.
- **Anthropic API key:** none in env (`ANTHROPIC_BASE_URL` is the session's own; no `ANTHROPIC_API_KEY`). The agent
  ships "not configured", and its tests use a mocked client.

## Build decisions
- Branch naming: `rebuild` (orphan) + lane branches `lane/<x>-<name>`, as the prompt directs. The session's default
  `claude/…` branch is not used for this work.
- Worktrees live in `/home/user/wt/<lane>`.
- Migration number blocks: Wave 0 `0001–0099`, A `0100–0199`, B `0200–0299`, C `0300–0399`, D `0400–0499`,
  E `0500–0599`, F `0600–0699`, G `0700–0799`, H `0800–0899`, migration tooling `0900–0999`.
- Pushing while public: Oli chose "Push now while public" (2026-12-15). `rebuild` and lane branches are pushed as
  work lands. They carry no statement data and no personal keywords. The repo is still public. Making it private
  remains Oli's action.

## Wave 1 review decisions
- **Flexible rollover is single-cycle** (supersedes the first Lane D brief, which chained it). It matches the approved
  mock-up ("The £240 flexible underspend rolls into December" = Nov flexible budget £2,100 − actual £1,860).
  Rollover into N = max(0, flexible base budget(N−1) − flexible actual(N−1)). The base budget excludes rollover
  received. Underspend older than one cycle is not carried. Chaining would inflate safe-to-spend indefinitely.
- **Subscriptions detection runs across all spending buckets.** Lane F first excluded the fixed bucket, but the default
  "Subscriptions" category is fixed, so nothing real would have been detected. Noise (mortgage, council tax) is handled
  by a user "Ignore" action, never by a guess. Ignore and un-ignore events are written to `import_audit`, because the
  `subscription_events.kind` check list is closed and migrations are additive-only.
- **"Unused-looking" subscriptions are not flagged.** There is no usage data, so flagging them would be a guess.
- **One-offs:** cycles left counts from the current cycle up to (not including) the due cycle, which matches every pot
  in the mock-up. A pot is covered if saved + last contribution × remaining cycles reaches the target. A one-off with no
  pot is never covered. "Plan the cycle around it" takes `oneOffId` (pot id or item id), so pot-less one-offs can be
  planned too.
- **Loans with an unknown rate** show payoff "Unknown: rate not set" (rule 2), even where the mock-up's sample shows a
  count.
- **Home:** an empty pots or loans list now reads £0. It is a fact once Lane E is real. Unknown is used only when the
  figure can't be computed.
- **Home's 12-cycle trend** (`getBucketTotalsByCycle`) excludes uncategorised spend, because no bucket is guessed.
  The Spending screen shows uncategorised spend as its own row.
- **Rules added by hand** in `/categories` are stored with source `learned`. The schema allows seed, learned and agent.
- **Navigation:** Categories is a small secondary nav item next to Settings. The 9 primary items stay as in the mock-up.
- **`pnpm demo`** uses `cross-env`, so it works in Windows PowerShell.
- **Known gap, not fixed:** foreign keys do not check that the referenced row has the same owner. A user who knew another
  user's pot or loan UUID could attach a row to it under their own owner_id. Nothing leaks under RLS, and v1 is single
  household. A candidate for a later additive trigger migration.
- **Agent refusal fallbacks:** not enabled. The model comes only from `ANTHROPIC_MODEL`, so a server-side fallback model
  list would hard-code a model. A `refusal` stop reason is handled explicitly in the UI instead.

## Wave 2 and final review decisions
- **Over-budget alerts cover the current cycle and the cycle that just closed.** The brief said current only, but the
  mock-up's alert ("Shopping is £79 over budget") is a closed-cycle figure.
- **The close recap is registered from the Next-side approve action** (`registerCloseRecapHook`), not inside the import
  module. `@/features/import/api` must load outside Next for the migration CLI, and its import-graph test (which also
  follows lazy imports) stays unchanged. The recap runs after the posting transaction; a failure is audited and never
  undoes the posting. With a model configured, approving a statement waits for the recap prose to be written.
- **Agent tools are read-only.** Every tool call runs inside a read-only transaction, so Postgres refuses any write.
  Rule proposals come from the recap step and stay pending until Oli approves them.
- **Agent request shape:** model, `max_tokens` 16000, system, messages and tools only. No effort or thinking setting is
  sent, so the configured model's defaults apply. Thinking blocks are passed back unchanged within an Ask.
- **Figures in an answer that fail verification are still shown, marked "(unverified)"**, and pound amounts in the prose
  that no verified figure backs are listed under "Not checked against the ledger. Do not rely on these."
- **Phone layout (390px):** no page scrolls sideways. Wide tables (Query, the Budget fixed table, the Import statement
  list) scroll inside their own card. On Query the amount sits next to the description, so it is mostly in view.
- **The real-data scan covers every blob in the history of `rebuild`.** One line in this file named a payment-processor
  keyword from the old board's rules (not statement data). It has been reworded; the earlier wording stays in the
  branch history, because rewriting `rebuild` history would need a force-push.
