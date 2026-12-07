// Runs the real migrations in an in-memory Postgres that mimics Supabase's client roles
// (anon, authenticated) and auth.uid(), then checks what those roles can do.
import { describe, it, expect, beforeAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const pg = new PGlite();
const ALICE = "11111111-1111-1111-1111-111111111111", BOB = "22222222-2222-2222-2222-222222222222";
const asUser = async <T>(uid: string, sql: string, params: unknown[] = []) => {
  await pg.exec(`set role authenticated; select set_config('test.uid', '${uid}', false);`);
  try { return (await pg.query<T>(sql, params)).rows; } finally { await pg.exec("reset role;"); }
};

beforeAll(async () => {
  await pg.exec(`
    create role anon nologin; create role authenticated nologin;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated;
    grant execute on function auth.uid() to anon, authenticated;
  `);
  const dir = path.resolve("supabase/migrations");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(fs.readFileSync(path.join(dir, f), "utf8"));
  for (const [id, email] of [[ALICE, "a@x.test"], [BOB, "b@x.test"]]) {
    await pg.query("insert into burnrate.users (id, email, backup_key) values ($1, $2, 'k')", [id, email]);
    await pg.query("insert into burnrate.user_state (user_id, version, state) values ($1, 1, '{}')", [id]);
  }
});

describe("Supabase client roles vs the burnrate schema", () => {
  it("anon and authenticated have no access at all", async () => {
    await expect(asUser(ALICE, "select * from burnrate.user_state")).rejects.toThrow(/permission denied/);
    await pg.exec("set role anon;");
    await expect(pg.query("select * from burnrate.plaid_items")).rejects.toThrow(/permission denied/);
    await pg.exec("reset role;");
  });

  it("even if someone grants access by mistake, the deny policy returns nothing", async () => {
    await pg.exec("grant usage on schema burnrate to authenticated; grant select, insert, update, delete on burnrate.user_state to authenticated;");
    expect(await asUser(ALICE, "select user_id from burnrate.user_state")).toEqual([]);
    await expect(asUser(ALICE, "insert into burnrate.user_state (user_id, version, state) values ($1, 1, '{}')", ["33333333-3333-3333-3333-333333333333"])).rejects.toThrow(/row-level security/);
  });

  it("and if the deny policy were also removed, owner_only still blocks other users' rows", async () => {
    await pg.exec("drop policy deny_client_roles on burnrate.user_state; create policy wide_open on burnrate.user_state for all to authenticated using (true) with check (true);");
    expect((await asUser<{ user_id: string }>(ALICE, "select user_id from burnrate.user_state")).map((r) => r.user_id)).toEqual([ALICE]);
    await expect(asUser(ALICE, "update burnrate.user_state set version = 99 where user_id = $1 returning user_id", [BOB])).resolves.toEqual([]);
    await expect(asUser(ALICE, "update burnrate.user_state set user_id = $1 where user_id = $2", [BOB, ALICE])).rejects.toThrow(/row-level security/);
    const bob = await pg.query<{ version: number }>("select version from burnrate.user_state where user_id = $1", [BOB]);
    expect(bob.rows[0].version).toBe(1);
  });

  it("every burnrate table has RLS on", async () => {
    const r = await pg.query<{ relname: string; relrowsecurity: boolean }>("select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'burnrate' and c.relkind = 'r'");
    expect(r.rows.length).toBeGreaterThanOrEqual(13);
    expect(r.rows.filter((x) => !x.relrowsecurity)).toEqual([]);
  });

  it("migrations are safe to run twice", async () => {
    await pg.exec("drop policy wide_open on burnrate.user_state;");
    const dir = path.resolve("supabase/migrations");
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) await pg.exec(fs.readFileSync(path.join(dir, f), "utf8"));
    expect((await pg.query("select 1 from burnrate.users")).rows.length).toBe(2);
  });
});
