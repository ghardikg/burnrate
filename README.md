# BurnRate

**Know where every dollar goes.** A personal-finance web app built for a college student's real money: roommates, rent, part-time paychecks and a credit card. It connects to banks through Plaid, works out how much is safe to spend before the next paycheck, and has an AI coach that answers questions from your actual numbers.

![BurnRate home screen with sample data](docs/screenshots/home.png)

| Safe to spend, with the math shown | Phone layout |
|---|---|
| ![Plan: safe-to-spend breakdown and runway chart](docs/screenshots/plan.png) | <img src="docs/screenshots/mobile-home.png" alt="BurnRate on a phone" width="260"> |

*All screenshots use the built-in sample data. No real accounts.*

## What it does

- **Bank sync** via Plaid: up to 2 years of transactions, merchant names, categories, recurring bills and card statement details. PDF and CSV statement import for banks you don't connect.
- **Safe to spend** until your next paycheck, showing exactly which bills, buffer and balances went into the number, and flagging stale data instead of guessing.
- **Planning:** a bills and income calendar, cash runway, "what if" scenarios, and a 1,000-run simulation of the chance you'll come up short this month.
- **Splits** with roommates and friends, budgets, subscriptions and credit-card payoff.
- **AI coach** using tool calling: the model asks read-only tools for totals computed in code, so it can't invent a balance or see more than it needs.
- Light and dark mode, phone and desktop layouts, a welcome tour and keyboard-accessible dialogs.

## Engineering highlights

- **One source of truth for money logic.** `shared/` is used by both browser and server. A single engine classifies every transaction (spending, income, refund, transfer, repayment), so totals never disagree between screens.
- **Security for financial data** ([SECURITY.md](SECURITY.md)):
  - Per-user isolation with Postgres row-level security as a second layer.
  - Plaid access tokens encrypted with AES-256-GCM.
  - Verified, deduplicated Plaid webhooks.
  - Database-backed rate limits that work across server instances.
  - CSRF and origin checks, and a content security policy.
  - Real bank-access revocation with a retry queue.
  - Account deletion that reports honestly when a step fails.
- **AI cost and safety controls:**
  - Per-user and monthly token ceilings.
  - Consent before any data goes to a provider.
  - Bank and merchant text treated as data, never instructions.
- **Tested:** 62 automated tests, including two-user isolation, cross-user attacks, webhook forgery and replay, disconnect during a sync, and AI limits. CI runs the type check, tests, build and a dependency audit on every pull request.

**Stack:** React 19, TypeScript, Vite, Express 5, PostgreSQL (Supabase, or embedded PGlite locally), Plaid, any OpenAI-compatible AI API (Groq, Gemini or a local Ollama model), Vitest, GitHub Actions.

## Run it

Needs Node 24 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5173. Click **Just looking? Explore with sample data** to try every feature without an account.

With no `.env`, everything still runs locally: data goes into an embedded Postgres in `data/pg` (the same SQL Supabase runs), sign-in is handled by BurnRate itself, and email links are printed in the server log.

- `npm test`: tests for the money logic (pending→posted, transfers, splits, refunds, no duplicates on re-import, statement reading, bill detection…) and for security (account isolation, webhooks, disconnect, deletion, AI limits)
- `npm run typecheck`
- `npm run build`, then `npm start`: production server on `PORT` serving the site and the API together

## Connect your services

Copy `.env.example` to `.env` and fill in what you use. Restart `npm run dev` after editing it.

### Supabase (database + sign-in)

1. Create a project at supabase.com.
2. **Database**: Project Settings → Database → Connection string (URI) → set `DATABASE_URL`. Then run `npm run migrate` to create the tables (the SQL is in `supabase/migrations/`). Row level security is on, and Supabase's browser roles are denied: only the BurnRate server, through `DATABASE_URL`, can read them.
3. **Sign-in**: Project Settings → API → set `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` (server only; never put it in the website).
4. Authentication → URL Configuration: set the Site URL to your `APP_URL` and add `APP_URL/signin` and `APP_URL/reset` to the redirect URLs.

Supabase then stores passwords and sends the confirm-email and reset-password emails. BurnRate keeps its own session cookie on top, which is what powers the inactivity lock, the wait after 5 wrong passwords, and passkey unlock.

### Plaid (bank data)

Set `PLAID_CLIENT_ID`, `PLAID_SECRET` and `PLAID_ENV` (`sandbox` to test; the sandbox login is `user_good` / `pass_good`). When you connect a bank, BurnRate pulls up to 2 years of transactions and then:

- uses Plaid's merchant name and detailed category for **what each purchase was** (e.g. "Coffee", "Online marketplaces") and its type;
- asks Plaid's **recurring transactions** endpoint which charges are regular, and turns them into bills, subscriptions and paychecks with their **next date and estimated amount** on the Plan → Bills & income calendar. If that Plaid product isn't enabled on your account, BurnRate's own pattern detection still finds them;
- reads card statement balance, due date, minimum and APR from Plaid Liabilities.

For automatic updates set `PLAID_WEBHOOK_URL` to a public URL ending in `/api/plaid/webhook`. Otherwise use **Sync now** in Settings.

### Statements (PDF) without a bank connection

Settings → Import statements → **PDF statements** (or Add account → Upload statements). Choose one or more statements; BurnRate reads every transaction, matches the account by its last 4 digits, and shows the bills, subscriptions and paychecks it found with next dates and amounts. Re-importing a statement never duplicates anything. CSV downloads work too.

With an AI key set, the AI reads the statement text and labels each line (clean merchant, what it was, category, how often it repeats). Without it, a built-in parser reads the dates and amounts and spots the obvious regular payments (rent, utilities, phone, known subscriptions, paychecks).

### AI (free options)

Any OpenAI-compatible provider works (`server/ai.ts`). Set one of:

- `GEMINI_API_KEY`: free key from https://aistudio.google.com/apikey. Default model `gemini-3.5-flash-lite`. On the free tier Google may use what's sent to improve its products.
- `GROQ_API_KEY`: from https://console.groq.com/keys. Text uses `openai/gpt-oss-120b`, receipts use `qwen/qwen3.8-27b`.
- `AI_PROVIDER=ollama`: runs on your own computer, nothing leaves it. Install Ollama, then `ollama pull qwen3:8b` (and `qwen3-vl:8b` for receipts).
- `XAI_API_KEY`: Grok (paid).

`AI_MODEL`, `AI_VISION_MODEL`, `AI_BASE_URL` and `AI_API_KEY` override the presets. The AI powers the coach, reading receipt photos to split a purchase across categories, and labelling statement lines. The coach gets data only by calling read-only tools that compute totals in code; the most it sees of individual purchases is date, merchant, category and amount for up to 20 at a time, never account numbers. Without a key, the coach answers from built-in rules using your real totals.

## Security

See [SECURITY.md](SECURITY.md) for alerts, key rotation, disabling an integration and restore
tests. With a Supabase `DATABASE_URL` the server does not change the schema on its own: run
`npm run migrate` before deploying a version with new migrations.

## How it's built

- `shared/`: all the money logic, used by both the browser and the server so there's one set of numbers. `reducer.ts` holds every change; `engine.ts` classifies each transaction (spending, income, refund, transfer, repayment) and is the only place totals come from; `recurring.ts` finds bills and subscriptions; `statement.ts` reads statements; `planning.ts` has safe-to-spend, runway and the 1,000-run shortfall simulation; plus `credit.ts`, `insights.ts`, `splits.ts`, `csv.ts`, `demo.ts`.
- `server/`: Express. `db.ts` (Supabase Postgres, or embedded Postgres locally), `auth.ts` (Supabase Auth + sessions, lock, passkeys), `plaid.ts`, `ai.ts`, `coach.ts`, `statement.ts`.
- `src/`: React site. Pages: Home, Spending, Activity (with Review and Insights), Plan (safe to spend, bills calendar, what-if, shortfall risk, budgets, credit cards), Split, Coach, Settings.

## License

Copyright © 2026 Hardik Gupta. All rights reserved. This code is shared for viewing as a portfolio project; it may not be copied, modified, distributed or used without written permission. See [LICENSE](LICENSE).
