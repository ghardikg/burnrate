# BurnRate

Know where every dollar goes. A personal-finance website for one college student (roommates, rent, part-time paychecks, a credit card). It works in desktop and phone browsers, in light and dark mode (the sun/moon button in the header, or Settings → Appearance).

Built on **Supabase** (database and sign-in), **Plaid** (bank connections) and an optional AI provider such as free **Google Gemini** (AI coach, receipt reading and labelling statement transactions).

## Run it

Needs Node 24 or newer.

```bash
npm install
npm run dev
```

Open http://localhost:5173. Click **Just looking? Explore with sample data** to try every feature without an account.

With no `.env`, everything still runs locally: data goes into an embedded Postgres in `data/pg` (the same SQL Supabase runs), sign-in is handled by BurnRate itself, and email links are printed in the server log.

- `npm test`: tests for the money logic (pending→posted, transfers, splits, refunds, no duplicates on re-import, statement reading, bill detection…)
- `npm run typecheck`
- `npm run build`, then `npm start`: production server on `PORT` serving the site and the API together

## Connect your services

Copy `.env.example` to `.env` and fill in what you use. Restart `npm run dev` after editing it.

### Supabase (database + sign-in)

1. Create a project at supabase.com.
2. **Database**: Project Settings → Database → Connection string (URI) → set `DATABASE_URL`. BurnRate creates its tables on start-up (the SQL is in `supabase/migrations/`, so `supabase db push` works too). Row level security is on with no policies: only the BurnRate server, through `DATABASE_URL`, can read them.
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

`AI_MODEL`, `AI_VISION_MODEL`, `AI_BASE_URL` and `AI_API_KEY` override the presets. The AI powers the coach, reading receipt photos to split a purchase across categories, and labelling statement lines. The coach only receives totals (categories, budgets, subscriptions, what friends owe), never individual transactions or account numbers. Without a key, the coach answers from built-in rules using your real totals.

## Security

See [SECURITY.md](SECURITY.md) for alerts, key rotation, disabling an integration and restore
tests. With a Supabase `DATABASE_URL` the server does not change the schema on its own: run
`npm run migrate` before deploying a version with new migrations.

## How it's built

- `shared/`: all the money logic, used by both the browser and the server so there's one set of numbers. `reducer.ts` holds every change; `engine.ts` classifies each transaction (spending, income, refund, transfer, repayment) and is the only place totals come from; `recurring.ts` finds bills and subscriptions; `statement.ts` reads statements; `planning.ts` has safe-to-spend, runway and the 1,000-run shortfall simulation; plus `credit.ts`, `insights.ts`, `splits.ts`, `csv.ts`, `demo.ts`.
- `server/`: Express. `db.ts` (Supabase Postgres, or embedded Postgres locally), `auth.ts` (Supabase Auth + sessions, lock, passkeys), `plaid.ts`, `ai.ts`, `coach.ts`, `statement.ts`.
- `src/`: React site. Pages: Home, Spending, Activity (with Review and Insights), Plan (safe to spend, bills calendar, what-if, shortfall risk, budgets, credit cards), Split, Coach, Settings.
