-- BurnRate schema. Safe to run more than once.
-- Everything lives in its own "burnrate" schema so it never clashes with other apps' tables
-- in the same project, and Supabase's public API (which serves the "public" schema) can't reach it.
create schema if not exists burnrate;
-- Only the BurnRate server touches these tables (through DATABASE_URL). Row level security is
-- on with no policies, so Supabase's public API keys (anon / authenticated) can't read them.

create table if not exists burnrate.users (
  id text primary key,                 -- Supabase Auth user id (or a local id in development)
  email text not null unique,
  pw_hash text,                        -- only used without Supabase Auth (local development)
  confirmed boolean not null default false,
  created_at timestamptz not null default now(),
  fails integer not null default 0,
  lockouts integer not null default 0,
  wait_until double precision not null default 0,
  backup_key text not null
);
create table if not exists burnrate.sessions (
  id text primary key,
  user_id text not null references burnrate.users(id) on delete cascade,
  created_at double precision not null,
  last_seen double precision not null,
  locked boolean not null default false,
  challenge text
);
create table if not exists burnrate.tokens (
  hash text primary key,
  user_id text not null references burnrate.users(id) on delete cascade,
  kind text not null,
  expires double precision not null
);
create table if not exists burnrate.user_state (
  user_id text primary key references burnrate.users(id) on delete cascade,
  version integer not null,
  state jsonb not null
);
create table if not exists burnrate.plaid_items (
  id text primary key,
  user_id text not null references burnrate.users(id) on delete cascade,
  access_token text not null,          -- encrypted with APP_SECRET
  plaid_item_id text,
  cursor text,
  institution text,
  status text not null default 'ok',
  error text,
  last_sync double precision
);
create index if not exists plaid_items_item_idx on burnrate.plaid_items(plaid_item_id);
create table if not exists burnrate.passkeys (
  id text primary key,
  user_id text not null references burnrate.users(id) on delete cascade,
  public_key bytea not null,
  counter integer not null,
  transports text,
  name text,
  created_at timestamptz not null default now()
);
create table if not exists burnrate.ai_usage (user_id text not null, ts double precision not null);
create index if not exists ai_usage_idx on burnrate.ai_usage(user_id, ts);

alter table burnrate.users enable row level security;
alter table burnrate.sessions enable row level security;
alter table burnrate.tokens enable row level security;
alter table burnrate.user_state enable row level security;
alter table burnrate.plaid_items enable row level security;
alter table burnrate.passkeys enable row level security;
alter table burnrate.ai_usage enable row level security;
