
Personal household finance board for one household. Ground-up rebuild. The old board
(single index.html + Google Sheet, repo oliversabrams-glitch/BirchwoodBudget) is reference
only: nothing is reused except what its parser teaches about the Investec statement layout.

## Fixed decisions
- Stack: Next.js (App Router, TypeScript), Supabase (Postgres, Auth, Storage), Vercel. Same family as Zebiboard.
- Supabase is the only data store. NO Google Sheet connection of any kind.
- Private app: sign-in required for every route. Single household; allow a second login later (not v1).
- Statement-fed: data arrives by uploading Investec statements (PDF) and Amex statements (CSV; PDF fallback).
  The import layer is an adapter interface so a live bank feed can be added later without touching the ledger.
- Money is stored as integer pence. Never floats. All displayed totals are derived from ledger rows.
- Budget cycles run 24th to 23rd (cycle named by the month it ends in). Cycle start day is a setting, default 24.
- Phone-friendly: every screen works at 390px wide. Desktop is a dark evergreen sidebar + content + agent panel.
- The agent ("Birch", placeholder name, must be a setting) reads and proposes; the user approves. It never moves
  money, never signs in to a bank or merchant, never cancels anything itself.

## Design reference
`docs/design/mockup.dc.html` is the approved clickable mock-up (a design-canvas component file: the markup inside
<x-dc> is the layout, the script block at the bottom holds sample data and the display logic). Match its
screens, hierarchy, copy tone and look: evergreen #10261D sidebar with icons, #EFF2ED ground, white cards with
soft shadow and 18px radius, green #1D6B4B primary, Inter body + Space Grotesk headings/numbers, tabular
numerals, hero panel on Home. Its figures are invented sample data: never ship them as real data. Use them
only as the seed for a clearly labelled demo mode / test fixtures.

## Screens (all in the mock-up)
1. Home — last closed cycle hero (spent vs budget ring, under/over, safe-to-spend next cycle, into pots, loans
   left); one-off warning card; bucket bars; 12-cycle trend; top savings pointers; coming up.
2. Import — upload → reconcile → review queue → approve → posted. Nothing posts until it ties and is approved.
3. Spending — 12-cycle stacked chart (Fixed / Non-monthly / Flexible; or one category stacked by sub-category
   with its budget line); click a cycle for the category breakdown vs each category's 12-cycle average, with
   sub-category breakdown; cycle x category grid with heat shading; grid rows expandable to sub-categories.
4. Budget — cycle view (three bucket tables: budget / actual / left) and Year plan (headline tiles, next-12-cycles
   chart with one-offs marked covered/uncovered, plan-by-category table vs last 12 actual). Flexible underspend
   rolls forward.
5. One-offs — pots with target, due date, per-cycle amount (remaining / cycles left); watch list for next 3 cycles.
6. Loans — balance, payment, payments left, payoff date; what-if on changing the payment.
7. Subscriptions — recurring charges detected across both accounts; monthly and annual cost; flags (price rise,
   duplicate, new); "Cancel this" marks cancel-requested, shows prepared steps/draft, and the next import checks
   whether the charge stopped.
8. Insights — savings pointers with evidence, a per-year figure each, running total; links to the evidence.
9. Query — filter the ledger by account, category, sub-category, merchant, date, tag; total follows the filter.
10. Agent panel — "Needs you" (alerts, proposals to approve) and Ask (plain-English questions answered from the
    ledger, every figure with its source rows).

## Feature list (v1 = everything below except where marked LATER)
A. Core
 1. Statement import: Investec PDF, Amex CSV (PDF fallback). Original file kept in private storage.
 2. Reconciliation: opening balance + transactions must equal the statement's closing balance to the penny,
    per statement. If it does not tie, nothing posts and the gap is shown. Card-transaction sections of the
    Investec statement must be included (the old parser dropped everything after "Card Transactions for").
 3. Transfer matching: the Amex payment leaving Investec and the payment received on Amex are one transfer,
    never spend. Card spend is counted once.
 4. 12-cycle budget on 24th-to-23rd cycles, with rollover of flexible underspend.
 5. Three buckets: Fixed, Non-monthly (pots), Flexible.
 6. One-off pots: target, due date, per-cycle amount = remaining / cycles left.
 7. One-off warnings: one cycle ahead by default (lead time is a setting); says whether the pot covers it;
    if not, shows the shortfall and the reduced flexible budget for that cycle; one action plans the cycle
    around it (that cycle only).
 8. Loan tracker: payoff dates and what-if.
 9. Safe-to-spend figure for the next cycle (flexible budget + rollover − uncovered one-offs).
10. Query view and reports.
11. Categories with sub-categories (two levels). Rules engine: merchant/description rules that learn from
    corrections, with priority, and a review queue for anything unmatched. Tags across categories.
12. Spending history: every transaction categorised, cycle by cycle (screen 3).
13. Subscriptions detection and cancel-request tracking (screen 7).
14. Insights: over-budget pointers (saving = what the year would have cost less had the category stayed at
    budget in the cycles it went over; pointers under £100/yr hidden; both thresholds are settings),
    subscription pointers, each with evidence.
B. Agent (build after A is merged)
15. Ask: plain-English questions answered ONLY from ledger queries, with source rows cited. No speculation.
16. Monthly close recap written after each approved import.
17. "Needs you": over-budget alerts, duplicate/new/price-rise subscription flags, one-off warnings, proposed
    category rules. Proposals change nothing until approved.
18. Hand statements to the agent in chat: same import pipeline, same reconcile gate, same approval.
C. LATER (do not build in this run): WhatsApp channel, Claude connector (MCP endpoint), live bank/Amex feed,
   net worth, second household login, receipt scan, needs/wants/savings split.

## Migration (one-off, LATER, needs Oli's exports — do not block the build on it)
Old Google Sheet tabs as CSV, loans from browser localStorage key `birchwood_repayments`, and the five
Investec statement PDFs re-run through the new import. Build the importers and a documented runbook; do not
run them. Never call the Google Sheets API.

## Non-negotiable rules
- Never guess a figure, account detail, merchant mapping or statement format. Unknown = flagged as unknown.
- Additive-only database migrations.
- Real statements and anything derived from them never enter the git repo, test fixtures, logs or reports.
  Fixtures are synthetic. Account numbers masked to last 4 everywhere, including the UI.
- Secrets only via environment variables. No keys in the repo.
