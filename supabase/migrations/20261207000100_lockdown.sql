-- Lock the burnrate schema away from Supabase's client roles. Safe to run more than once.
--
-- The browser never talks to these tables: every read and write goes through the BurnRate server,
-- which connects as the table owner (DATABASE_URL) and scopes every query to the signed-in user's id.
-- So the correct posture for the client roles (anon, authenticated) is: no grants, and RLS that
-- denies everything. On top of that, user-owned tables get an owner-only RESTRICTIVE policy, so even
-- if someone later grants access and adds a permissive policy by mistake, a user can still never
-- read, insert or update a row under another user's id.
--
-- The table owner (the server's connection) is not subject to these policies; that path is
-- protected by the server's own checks. On local PGlite (no anon/authenticated roles, no auth.uid())
-- this migration only enables RLS.

do $$
declare
  t text;
  has_roles boolean := exists (select 1 from pg_roles where rolname = 'anon') and exists (select 1 from pg_roles where rolname = 'authenticated');
  has_uid boolean := exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'auth' and p.proname = 'uid');
  all_tables text[] := array['users','sessions','tokens','user_state','plaid_items','passkeys','ai_usage',
                             'schema_migrations','rate_limits','webhook_events','plaid_revocations','security_events','deletion_jobs'];
  owned text[] := array['sessions','tokens','user_state','plaid_items','passkeys','ai_usage'];
begin
  foreach t in array all_tables loop
    execute format('alter table burnrate.%I enable row level security', t);
  end loop;

  if has_roles then
    execute 'revoke all on schema burnrate from anon, authenticated';
    execute 'revoke all on all tables in schema burnrate from anon, authenticated';
    execute 'revoke all on all sequences in schema burnrate from anon, authenticated';
    execute 'revoke all on all functions in schema burnrate from anon, authenticated';
    execute 'alter default privileges in schema burnrate revoke all on tables from anon, authenticated';
    execute 'alter default privileges in schema burnrate revoke all on sequences from anon, authenticated';
    execute 'alter default privileges in schema burnrate revoke all on functions from anon, authenticated';

    foreach t in array all_tables loop
      execute format('drop policy if exists deny_client_roles on burnrate.%I', t);
      execute format('create policy deny_client_roles on burnrate.%I as restrictive for all to anon, authenticated using (false) with check (false)', t);
    end loop;

    if has_uid then
      foreach t in array owned loop
        execute format('drop policy if exists owner_only on burnrate.%I', t);
        execute format('create policy owner_only on burnrate.%I as restrictive for all to authenticated using (user_id = (select auth.uid())::text) with check (user_id = (select auth.uid())::text)', t);
      end loop;
      execute 'drop policy if exists owner_only on burnrate.users';
      execute 'create policy owner_only on burnrate.users as restrictive for all to authenticated using (id = (select auth.uid())::text) with check (id = (select auth.uid())::text)';
    end if;
  end if;
end $$;
