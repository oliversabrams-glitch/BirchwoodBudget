# Birchwood Budget — working rules for Claude Code

Private household finance board. Spec: `docs/SPEC.md` (authoritative). Design: `docs/design/mockup.dc.html`.
Decisions: `docs/DECISIONS.md`. Status: `docs/STATUS.md`.

## Binding rules
1. Money is integer pence. No floats, no rounding of stored values.
2. Never guess a figure, account detail, merchant mapping or statement format. If it is not in the data,
   show it as unknown and flag it. A parser that is unsure fails the reconciliation gate; it does not guess.
3. Nothing posts to the ledger unless the statement reconciles to its printed closing balance to the penny
   and the user has approved the import.
4. Additive-only database migrations. No drops, no renames, no rewriting history.
5. Real bank or card statements, and anything derived from them, never enter the rebuild branch, its
   tests, fixtures, logs, commit messages, PR text or any report. Fixtures are synthetic. Account numbers
   are masked to the last 4.
6. No secrets in the repo. Environment variables only. No Google Sheets code of any kind.
7. The agent reads and proposes. It never moves money, never signs in to a bank or merchant, and changes
   nothing without an approved proposal.
8. Never run a dev server in the foreground. Background it, log to a file, poll for health, stop it after.
9. A failing gate is never bypassed, skipped or weakened. Report it.
10. Sample figures from the design mock-up are demo-mode seed data only and must be labelled as sample.
11. Never commit to, merge into, force-push or change settings on `main`. Cutover is Oli's decision.
