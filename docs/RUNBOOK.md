# Birchwood Budget: going live (runbook)

For Oli, on Windows, in **PowerShell**. You need no coding. Nothing is installed globally: every tool runs through
`npx`, which comes with Node.js. Each step says what you should see. If something doesn't match, stop and ask.

> Before anything else: make the GitHub repo **private** (GitHub, the repo, Settings, General, Danger Zone,
> Change visibility). Today it is public, and the old board's statements on `main` are visible to anyone.

---

## 0. One-time setup on your PC (10 minutes)

1. Install **Node.js LTS** from nodejs.org and accept the defaults. Close and reopen PowerShell afterwards.
2. Check it worked:
   ```powershell
   node -v
   ```
   You should see a version such as `v22.x`.
3. Get the new app's code. On GitHub, open the repo and switch the branch picker to **`rebuild`**, then
   **Code, Download ZIP**. Unzip it somewhere outside OneDrive, for example `C:\Birchwood\app`.
4. Open PowerShell in that folder: in File Explorer, open the folder, type `powershell` in the address bar and press Enter.
5. Install the app's packages (2 to 3 minutes):
   ```powershell
   npx pnpm@10 install
   ```

## 1. Try it on sample data first (optional, 2 minutes)

```powershell
npx pnpm@10 demo
```
Open http://localhost:3000. Every screen works on **sample data** (an amber "Sample data" badge shows on every page).
None of it is yours. Press `Ctrl+C` in PowerShell to stop it.

## 2. Create the Supabase project (10 minutes)

1. Go to supabase.com and sign in. Click **New project**: name `birchwood`, region **London (eu-west-2)**, and a
   strong database password. **Save the password in your password manager.**
2. Wait until the project says it is ready.
3. Collect these values and keep them in your password manager, never in a file inside the app folder:
   - **Project URL** and **anon public key**: Project Settings, API.
   - **service_role key**: same page. It is secret, so treat it like a bank password.
   - **Two connection strings**: click **Connect** at the top, then **Connection string**:
     - "**Session pooler**" (port **5432**): used once, to set up the database (step 3).
     - "**Transaction pooler**" (port **6543**): used by the app (`DATABASE_URL`, step 5).
     Replace `[YOUR-PASSWORD]` in each with your database password.

## 3. Set up the database tables (2 minutes)

This only works on a **new, empty** project. Never point it at another project, such as Masterboard.

```powershell
$env:DATABASE_URL = "paste the SESSION pooler string here"
npx pnpm@10 db:migrate
```
You should see a list of migration names applied, ending without errors. Running it again is safe: it applies
nothing twice. Close PowerShell afterwards so the value is forgotten.

## 4. Create your login (3 minutes)

In the Supabase dashboard:
1. **Authentication, Sign In / Providers**: make sure **Email** is on, and turn **off** "Allow new users to sign
   up". Nobody else can create an account.
2. **Authentication, Users, Add user, Create new user**: your email and a strong password, with **Auto Confirm
   User** ticked.
3. Copy your **User UID** from the users list. The migration tools need it later.

## 5. Deploy a private preview on Vercel (10 minutes)

These commands deploy the folder you downloaded (the `rebuild` code), not the old board.

```powershell
npx vercel@latest login
npx vercel@latest link
```
Answer the prompts: your own account, **create a new project**, name `birchwood-budget`, accept the default settings.

Add the settings. Each command asks you to paste a value. Choose **Preview** (and later Production) when asked:
```powershell
npx vercel@latest env add NEXT_PUBLIC_SUPABASE_URL
npx vercel@latest env add NEXT_PUBLIC_SUPABASE_ANON_KEY
npx vercel@latest env add DATABASE_URL
npx vercel@latest env add SUPABASE_SERVICE_ROLE_KEY
```
For `DATABASE_URL`, paste the **Transaction pooler** string (port 6543). Do **not** add `DEMO_MODE`.

Deploy a preview:
```powershell
npx vercel@latest
```
It prints a **Preview** URL. Vercel keeps previews behind your Vercel login by default; leave that on.

Back in Supabase, open **Authentication, URL Configuration** and set **Site URL** to that preview URL.

## 6. Check it (5 minutes)

Open the preview URL, sign in with the login from step 4, and click through every screen: Home, Import, Spending,
Budget, One-offs, Loans, Subscriptions, Insights, Query, Categories, Settings. With no statements yet, screens show
empty or "Unknown" states. That is correct, because nothing is invented.

## 7. Turn on Birch, the assistant (optional, 5 minutes)

1. Create an API key in the Anthropic Console (console.anthropic.com, API keys).
2. Add two settings, then redeploy:
   ```powershell
   npx vercel@latest env add ANTHROPIC_API_KEY
   npx vercel@latest env add ANTHROPIC_MODEL
   npx vercel@latest
   ```
   For `ANTHROPIC_MODEL`, enter the model id you want Birch to use, for example `claude-opus-5-5`.
Without these two settings, Birch shows "not configured". Everything else works without them.

## 8. Bring in your data

1. **Statements:** Import screen, then upload each Investec PDF and Amex CSV. Each statement must reconcile to its
   printed closing balance to the penny before you can approve it. Nothing posts without your approval.
   - **Amex CSV** has not been tested on a real export yet. The first upload asks you to confirm which column is
     which and the sign convention. Please send Claude one real Amex CSV so the format can be verified.
   - **Investec card-transaction sections** ("Card Transactions for ...") have not been seen in a real statement yet.
     A statement with one fails safely until its layout is confirmed.
2. **Old Google Sheet and saved loans:** follow `docs/MIGRATION.md`. Always do a dry run first; `--apply` writes. The
   tools read files you export and never connect to Google.

## 9. Going fully live (your decision)

When you are happy with the preview:
```powershell
npx vercel@latest --prod
```
Then update the Supabase **Site URL** to the production address. The old board on `main` keeps working until you
decide to retire it. Nothing in this runbook changes `main`.

---

### If something goes wrong

- **`npx` not recognised:** reinstall Node.js LTS, then reopen PowerShell.
- **"Not configured" page on the preview:** one of the step 5 settings is missing or mistyped. Fix it with
  `npx vercel@latest env rm NAME` followed by `env add`, then deploy again.
- **Sign-in fails:** check the user exists, is confirmed (step 4), and the Site URL matches the address you're using.
- **Uploads fail with a storage error:** `SUPABASE_SERVICE_ROLE_KEY` is missing in Vercel.
