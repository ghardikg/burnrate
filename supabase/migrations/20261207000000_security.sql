-- Security hardening: rate limits, webhook dedupe, Plaid revocation queue, AI usage budget,
-- redacted security events, deletion tracking. Safe to run more than once. Changes no existing rows
-- except filling sessions.auth_at from created_at.

create table if not exists burnrate.schema_migrations (
  version text primary key,
  applied_at timestamptz not null default now()
);

-- Fixed-window counters shared by every server instance. Keys are HMAC hashes, never raw IPs or emails.
create table if not exists burnrate.rate_limits (
  key text not null,
  win bigint not null,
  count integer not null,
  expires double precision not null,
  primary key (key, win)
);
create index if not exists rate_limits_expires_idx on burnrate.rate_limits(expires);

-- Plaid webhook bodies seen recently (sha256), so repeats and replays are acknowledged without work.
create table if not exists burnrate.webhook_events (
  body_hash text primary key,
  received_at double precision not null
);

-- One sync at a time per bank connection, across instances.
alter table burnrate.plaid_items add column if not exists sync_lease double precision not null default 0;

-- Plaid Items whose /item/remove call failed. Kept (token encrypted) only until revocation succeeds,
-- so the retry still works after a disconnect or an account deletion. No user_id on purpose: it must
-- outlive the account and holds no financial data.
create table if not exists burnrate.plaid_revocations (
  id text primary key,
  access_token text not null,
  user_hash text not null,
  reason text not null,
  attempts integer not null default 0,
  last_error text,
  created_at double precision not null,
  next_try double precision not null
);

-- AI usage now records tokens for the budget ceiling.
alter table burnrate.ai_usage add column if not exists tokens integer not null default 0;
alter table burnrate.ai_usage add column if not exists kind text;
alter table burnrate.ai_usage add column if not exists id bigserial;
create index if not exists ai_usage_ts_idx on burnrate.ai_usage(ts);

-- Redacted security and reliability events (no names, emails, amounts or tokens).
create table if not exists burnrate.security_events (
  id bigserial primary key,
  at double precision not null,
  type text not null,
  user_hash text,
  detail jsonb not null default '{}'::jsonb
);
create index if not exists security_events_at_idx on burnrate.security_events(at);
create index if not exists security_events_type_idx on burnrate.security_events(type, at);

-- Account deletions in progress or finished (pseudonymous; lets a failed deletion be retried and audited).
create table if not exists burnrate.deletion_jobs (
  user_hash text primary key,
  started_at double precision not null,
  finished_at double precision,
  steps jsonb not null default '{}'::jsonb
);

-- When the person last proved who they are in this session (sign-in, unlock, passkey).
alter table burnrate.sessions add column if not exists auth_at double precision;
update burnrate.sessions set auth_at = created_at where auth_at is null;

alter table burnrate.schema_migrations enable row level security;
alter table burnrate.rate_limits enable row level security;
alter table burnrate.webhook_events enable row level security;
alter table burnrate.plaid_revocations enable row level security;
alter table burnrate.security_events enable row level security;
alter table burnrate.deletion_jobs enable row level security;
