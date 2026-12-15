# Budget (lane D)

Cycle view, year plan, rollover and safe-to-spend. Money is integer pence throughout; a figure that is not in the
data is `null` / "Unknown" with a reason, never a guess.

## Budget model

`budgets` rows are set per **top-level** category (the bucket comes from the category: Fixed, Non-monthly, Flexible).

- `kind = 'year_plan'`, `cycle_id` null: the default per-cycle budget for the category.
- `kind = 'cycle'`, with a `cycle_id`: overrides the year plan for that cycle only.
- Resolution (`resolveBudgets`): cycle override, else year plan, else **no budget** (shown as "Not set" and adding nothing to totals).

Editing is inline on the Budget screen (server actions in `actions.ts`): "This cycle only" writes an override,
"Every cycle" writes the year plan, "Use plan" deletes an override.

## Actuals (the definition Lane C's Spending must match)

A transaction counts toward a cycle when it is `status = 'posted'`, `is_transfer = false`, and `posted_on` falls in the
cycle (start..end inclusive, current cycle start day). The category resolves to its top-level parent.

- Top-level bucket fixed / non_monthly / flexible: `actual = -sum(amount_pence)`. Money out is negative, so spend is
  positive; a refund (positive) nets the spend down; a category can net below zero.
- Bucket income / transfer: excluded.
- No category: **uncategorised**. Only money out counts, as its own flagged line, in no bucket. Uncategorised money in is
  not counted anywhere (it could be income or a refund; unknown).

`actualsOfTransactions` (pure, `actuals.ts`) is the reference; `fetchActuals` is the SQL; a test asserts they agree.

## Rollover (spec A.4)

Single-cycle, matching the approved mock-up ("The £240 flexible underspend rolls into December": Nov flexible budget
£2,100 less actual £1,860):

```
rollover into cycle N = max(0, flexible BASE budget(N-1) - flexible actual(N-1))
```

`rolloverFromPrevious` (pure, `rollover.ts`). The base budget excludes any rollover received, so underspend older than
one cycle is not carried. Overspend floors at 0. `flexible_rollover_enabled = false` makes every rollover 0. Flexible
actual excludes uncategorised spend (it is in no bucket). A cycle before the first posted data rolls nothing.

If the previous cycle is still open, the figure uses spend so far and is flagged **provisional**. If the previous cycle
has not started, the rollover is unknown.

## Safe-to-spend (spec A.9)

`getSafeToSpendDetail(db, cycleId)`:
`flexible budget + rollover - uncovered one-offs`, using `getOneOffWarnings` from `@/features/pots/api`.

- Warnings in that cycle that are not `covered` and not `planned` are subtracted by their `shortfallPence`.
- A `planned` warning (the user planned the cycle around it) is taken out of the flexible budget instead and named in the
  note, so it is not subtracted twice. `flexibleBudgetPence` in the result is the reduced figure.
- Unknown (with a reason) when: any in-scope shortfall is `null`; no flexible budget is set; the rollover cannot be
  derived; the warnings are not implemented/unavailable; or the cycle is further ahead than
  `oneoff_warning_lead_cycles` (absence of a warning there would not mean "no one-offs").
- `getSafeToSpend` (the cross-lane contract) returns `null` when unknown; use the detail function for the reason.

## Year plan

Next 12 cycles run from the **current** cycle. Last 12 actual are the 12 most recent **closed** cycles; when the ledger
does not cover all 12 the comparison is unknown rather than a partial total. One-offs come from `getComingUp(db, asOf, 12)`;
coverage: an item matching a pot in `getPotsSummary` (same name and due date) uses that pot's `covered`; a one-off with
no pot is never covered (Lane E's rule); if the pots contract is unavailable it is shown as "coverage unknown".
