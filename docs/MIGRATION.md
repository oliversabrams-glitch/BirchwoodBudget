# Moving your old board's data across (one-off)

This is a one-time job. It uses files you export yourself. **Nothing connects to Google or any website**, and
**nothing is posted to your ledger** until a statement has reconciled and you have approved it on the Import screen.

Every command runs as a **dry run first** (it writes nothing and only prints counts and line numbers, never your
figures or names). Add `--apply` only when the dry run looks right.

## Before you start

1. Install Node.js and pnpm if you have not (ask for help once; it is a one-time step).
2. Open **PowerShell** in the project folder (File Explorer: open the folder, type `powershell` in the address bar, Enter).
3. Run `pnpm install` once.
4. The tools need two things from you, and neither is saved in any file:
   - `DATABASE_URL`: the database address Claude or the Supabase dashboard gives you (Project settings, Database,
     connection string). Set it for this PowerShell window only:
     `$env:DATABASE_URL = "paste-it-here"`
   - `--user <uuid>`: your user id (Supabase dashboard, Authentication, Users, the "User UID" column).
5. Put your exported files in a folder **outside** the project (for example `C:\Users\you\old-board`). Never put
   statements or exports inside the project folder.
6. Create your categories in the new app first: open **Categories** (small link under the main menu) and click
   **Create the default categories**, then rename or add any you need. The tools match by exact name and never
   invent a category.

If PowerShell says `pnpm` is not recognised, put `npx` in front of every command below (for example
`npx pnpm migrate:loans ...`); nothing needs installing globally.

## Step 1: export each Sheet tab as CSV

For each tab you want to bring across, open the old Sheet in your browser, click the tab, then
**File, Download, Comma-separated values (.csv)**. Google saves only the tab you are on, so repeat per tab.
Save them with simple names, for example `planner.csv`, `one-offs.csv`, `transactions.csv`.

You cannot choose columns: if the tab has extra columns the tool does not know, it **refuses the file** and tells you
which column numbers. Either delete those columns in the CSV, or add `--ignore-extra-columns` to say "ignore them".

### Planner tab, into budgets

```powershell
pnpm migrate:sheet-tab planner C:\Users\you\old-board\planner.csv --user <your-uuid> --first-year 2026
```

`--first-year` is the calendar year of the **April** column (April 2026 to March 2027 is `2026`). Each month column is
stored as the budget cycle that ends in that month. Income rows and totals are skipped. Existing budgets are never
overwritten.

### One-offs tab, into pots

```powershell
pnpm migrate:sheet-tab one-offs C:\Users\you\old-board\one-offs.csv --user <your-uuid>
```

Only items still marked unpaid come across. An item needs a full due date (day, month, year) and an amount. Something
like "Sep 2026" or "TBC" is **not guessed**: it is skipped and counted, and you add it by hand in the app.

### Transactions tab, into proposals (not into the ledger)

```powershell
pnpm migrate:sheet-tab transactions C:\Users\you\old-board\transactions.csv --user <your-uuid>
```

The old log is not a reconciled statement, so its transactions are **never** posted. It is only read to learn which
description you put in which category, and each lesson becomes a **pending proposal** for you to approve or reject in
the app. A description used with two different categories, or with a category that does not exist in the new app, is
skipped rather than guessed.

## Step 2: loans from the old board

1. Open the old board in your browser and go to the Repayment Tracker.
2. Press **F12** (browser DevTools), open the **Application** tab (in Firefox: **Storage**), then
   **Local Storage**, then click the old board's address.
3. Find the row named `birchwood_repayments`, click its **Value**, select everything and copy it.
4. Paste it into Notepad and save as `loans.json` (in your `old-board` folder). It starts with `{"loans":`.

```powershell
pnpm migrate:loans C:\Users\you\old-board\loans.json --user <your-uuid> --as-of 2027-01-31
```

`--as-of` is the date the balances are correct to (YYYY-MM-DD). Balance = original total minus the payments logged.
Things you owe come across as loans; entries marked "owed to you" have no home in the new app and are counted as
skipped. Start date and notes are not imported. The interest rate is left **unknown** (set it in the app).

## Step 3: re-run the statements

Put the statement files (PDF or CSV) in a folder outside the project, then:

```powershell
pnpm migrate:statements C:\Users\you\old-board\statements --user <your-uuid>
```

With `--apply`, each file is staged through the normal import. **Nothing is approved for you.** Open the **Import**
screen, check each statement reconciles to its printed closing balance, and approve it there. Files with identical
contents are only staged once.

## Reading the output

```
Planner -> budgets (DRY RUN, nothing written)
  would write budgets: 108
  skipped no_category_with_that_name: 2 (lines 14, 22)
  note: ignored 1 extra column(s) (you asked for this)
```

- `DRY RUN` or `APPLIED`: whether anything was written. Without `--apply` it is always a dry run.
- `would write X: n` / `written X: n`: how many rows of that kind go (or went) in.
- `skipped <reason>: n (lines ...)`: rows left out and why, with **line numbers in your file** so you can look at them.
  Common reasons: `no_category_with_that_name` (create the category, re-run), `unreadable_amount` (the cell is not a plain
  amount such as `1,234.56`), `due_date_not_a_full_date`, `amount_unknown`, `already_paid`, `*_already_present`
  (already imported on an earlier run; safe to re-run, nothing is duplicated).
- `note:` something ignored on purpose, shown as a count.
- `REJECTED: ...` the whole file was refused (wrong or unknown columns, bad JSON). Nothing was written. Fix the file
  or the option named in the message and run the dry run again.

If a command prints a short "stopped with an error" message, nothing further was attempted. Run it again without
`--apply` and read the summary. Keep your exported files private and delete them when you are done.
