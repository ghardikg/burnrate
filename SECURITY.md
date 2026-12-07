# BurnRate security runbook

What the server does to protect financial data, and what to do when something goes wrong.
Commands run from the project folder with the production `.env` loaded unless stated otherwise.

## What is in place (once this branch is deployed)

- **Isolation.** Each request is tied to one user through an httpOnly session cookie. Every query
  filters by that user. The `burnrate` schema is not reachable with the Supabase anon/authenticated
  keys: grants are revoked, a restrictive deny policy covers every table, and an `owner_only`
  policy is a second layer if a grant is ever added by mistake. Private API responses are `no-store`.
- **Bank tokens** are encrypted with `APP_SECRET` (AES-256-GCM) and never leave the server.
  Disconnecting calls Plaid `/item/remove`; failures are queued and retried every 10 minutes.
- **Webhooks** are verified (ES256 JWT signed by Plaid, 5-minute window, body hash), deduplicated,
  and ignored for connections being removed or already deleted.
- **Rate limits** live in the database, so they hold across several server instances.
- **AI** has per-user limits and a monthly ceiling across all users (`AI_*` in `.env.example`).
  The coach answers from tools that compute totals in code and return only needed fields.
- **Monitoring.** Security events are stored redacted (no emails, tokens, amounts or account
  numbers; users appear as a keyed hash) and printed as JSON lines.

## Daily checks

```bash
npm run security-report
```

Shows the last 24 hours of events by type, pending bank revocations, stuck deletions and AI usage.

## Alerts

Set `ALERT_WEBHOOK_URL` to a Slack or Discord incoming webhook. Every 5 minutes the server counts
events from the last 15 minutes and posts when a threshold is passed (at most every 15 minutes):

| Event | Likely meaning | First step |
|---|---|---|
| `authz_denied` (200) | Someone probing other users' IDs | `npm run security-report`; block the source at your host |
| `auth_failed` (50) | Password guessing | Confirm limits hold (`rate_limited` events); consider Supabase CAPTCHA |
| `csrf_blocked` (20) | Cross-site requests, or a new domain not in `EXTRA_ORIGINS` | Check which origin; add it only if it is yours |
| `webhook_invalid` (10) | Forged or misconfigured webhooks | Check `PLAID_WEBHOOK_URL` and the Plaid dashboard |
| `revocation_failed` (1) | Plaid removal failed; queued for retry | Settings → Retry, or see "Disable Plaid" below |
| `ai_budget_reached` / `ai_unusual` (1) | Runaway AI usage | Lower `AI_*` limits or set `AI_MONTHLY_TOKEN_BUDGET=0` |
| `sync_failed` (20) | Bank sync errors | Usually a Plaid outage or re-login needed |
| `deletion_failed` (1) | An account deletion stopped part way | See "Finish a stuck deletion" |
| `server_error` (20) | Unhandled errors | Read the redacted `server_error` lines in your host logs |

Numbers in brackets are the 15-minute counts that trigger an alert.

Your host's log search on `"type":"` gives the same events in real time.

## Rotate a key

Do one key at a time, then restart and check `npm run security-report`.

- **`APP_SECRET`** (encrypts bank tokens):
  1. Generate: `openssl rand -hex 32`.
  2. Move the current value to `APP_SECRET_PREVIOUS`, put the new one in `APP_SECRET`, restart.
  3. `npm run rotate-token-key` (prints counts only).
  4. Remove `APP_SECRET_PREVIOUS`, restart. Rate-limit counters and event hashes reset; that is expected.
- **`PLAID_SECRET`**: Plaid dashboard → Team settings → Keys → rotate. Update `.env`, restart.
  Existing access tokens keep working. If an access token itself leaked, disconnect that bank
  in the app (this calls `/item/remove`) and ask the user to reconnect.
- **`SUPABASE_SERVICE_ROLE_KEY`** / database password: Supabase → Project Settings → API (JWT keys)
  or Database → Reset password. Update `.env` and restart. Rotating the JWT secret signs everyone out.
- **AI key** (`GROQ_API_KEY` etc.): revoke in the provider console, create a new one, restart.
- **Sessions**: to sign everyone out, `delete from burnrate.sessions;` in the Supabase SQL editor.

## Disable an integration quickly

Remove its variables from the environment and restart. Data already stored stays.

- **Plaid**: remove `PLAID_CLIENT_ID`/`PLAID_SECRET`. Syncs and webhooks stop; users keep their data.
  Pending revocations wait until Plaid is re-enabled.
- **AI**: remove the AI key, or set `AI_MONTHLY_TOKEN_BUDGET=0` to stop all AI calls at once.
- **Sign-ups**: Supabase → Authentication → Providers → turn off "Allow new users to sign up".

## Finish a stuck deletion

`npm run security-report` lists deletions without `finished_at`. Usually the Supabase auth step
failed. Ask the user to try again from Settings (the bank-revocation step is safe to repeat), or
delete the auth user in Supabase → Authentication → Users and then retry.

## Test a backup restore (never into production)

1. Supabase → Database → Backups: note the newest backup or point-in-time.
2. Restore it into a **new, separate** Supabase project (Supabase "Restore to new project"), or
   download a backup and `pg_restore` into a local Postgres.
3. Point a local copy of BurnRate at it: `DATABASE_URL=<restored db>` with **no Plaid keys**,
   **no SMTP**, and AI disabled, so nothing talks to real banks or users.
4. `npm run migrate:check`, then `npm run check-ownership`; sign in with a test account you
   created before the backup and confirm its data loads.
5. Delete the restored project afterwards; it holds real customer data.

Note: deleted accounts remain in Supabase backups until those backups expire under Supabase's
retention for your plan. The app says this to users when they delete their account.

## Before deploying schema changes

```bash
npm run check-ownership   # read-only; flags orphaned or shared records
npm run migrate:check     # lists pending migrations, changes nothing
npm run migrate           # applies them
```
