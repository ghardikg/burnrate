// Postgres storage. In production this is your Supabase database (DATABASE_URL = the
// connection string from Supabase → Project Settings → Database). Without DATABASE_URL
// (local development) an embedded Postgres (PGlite) stores data in ./data/pg.
// The schema lives in supabase/migrations. Locally those run on start-up. Against a real
// database (DATABASE_URL) they never run on their own: `npm run migrate` applies them, and the
// server refuses to start while any are pending (MIGRATE_ON_START=1 overrides, e.g. for staging).

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DATA_DIR = path.resolve(process.env.DATA_DIR ?? "data");
const MIGRATIONS_DIR = path.resolve("supabase/migrations");
export const migrationFiles = () => fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
const readMigration = (f: string) => fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8");

type Row = Record<string, unknown>;
export interface Db {
  q<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs `fn` in a transaction (rolled back if it throws). */
  tx<R>(fn: (q: Db["q"]) => Promise<R>): Promise<R>;
  /** Runs a multi-statement SQL script (migrations only). */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

/** Applied migration versions (empty if the tracking table doesn't exist yet). */
async function applied(d: Db): Promise<Set<string>> {
  try { return new Set((await d.q<{ version: string }>("select version from burnrate.schema_migrations")).map((r) => r.version)); }
  catch { return new Set(); }
}
export async function pendingMigrations(d: Db): Promise<string[]> {
  const done = await applied(d);
  return migrationFiles().filter((f) => !done.has(f));
}
/** Applies pending migrations in order. Every migration is written to be safe to re-run. */
export async function migrate(d: Db, log = (_: string) => {}): Promise<string[]> {
  const todo = await pendingMigrations(d);
  if (!todo.length) return todo;
  await d.exec("create schema if not exists burnrate; create table if not exists burnrate.schema_migrations (version text primary key, applied_at timestamptz not null default now());");
  for (const f of todo) {
    log(`applying ${f}`);
    await d.exec(readMigration(f));
    await d.q("insert into burnrate.schema_migrations (version) values ($1) on conflict do nothing", [f]);
  }
  return todo;
}

export async function connect(opts: { migrateOnStart?: boolean } = {}): Promise<Db> {
  if (process.env.DATABASE_URL) {
    const { default: postgres } = await import("postgres");
    const sql = postgres(process.env.DATABASE_URL, { ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : "require", prepare: false, max: 10, onnotice: () => {} });
    const run = (s: typeof sql) => <T>(text: string, params: unknown[] = []) => s.unsafe(text, params as never[]) as unknown as Promise<T[]>;
    const d: Db = { q: run(sql), tx: (fn) => sql.begin((t) => fn(run(t as unknown as typeof sql))) as never, exec: async (s) => { await sql.unsafe(s); }, close: () => sql.end() };
    if (opts.migrateOnStart ?? true) {
      const todo = await pendingMigrations(d);
      if (todo.length && process.env.MIGRATE_ON_START === "1") await migrate(d, (m) => console.log("[migrate]", m));
      else if (todo.length) throw new Error(`Database migrations pending (${todo.join(", ")}). Run \`npm run migrate\` first.`);
    }
    return d;
  }
  const { PGlite } = await import("@electric-sql/pglite");
  const where = process.env.DATA_DIR === ":memory:" ? undefined : path.join(DATA_DIR, "pg");
  if (where) fs.mkdirSync(DATA_DIR, { recursive: true });
  const pg = new PGlite(where);
  // PGlite runs one query at a time; serialize transactions so they never interleave.
  let chain: Promise<unknown> = Promise.resolve();
  const q = async <T>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows;
  const d: Db = {
    q,
    tx: (fn) => {
      const p = chain.then(() => pg.transaction((t) => fn(async <T>(text: string, params: unknown[] = []) => (await t.query<T>(text, params)).rows)));
      chain = p.catch(() => {});
      return p;
    },
    exec: async (s) => { await pg.exec(s); },
    close: () => pg.close(),
  };
  if (opts.migrateOnStart ?? true) await migrate(d);
  return d;
}

// The migrate script sets BURNRATE_MIGRATE_SCRIPT=1 so the pending-migrations check doesn't stop it.
export const db: Db = await connect({ migrateOnStart: process.env.BURNRATE_MIGRATE_SCRIPT !== "1" });
export const one = async <T = Row>(sql: string, params?: unknown[]) => (await db.q<T>(sql, params))[0];

// Secret for encrypting bank access tokens at rest.
function loadSecret(): Buffer {
  if (process.env.APP_SECRET && process.env.APP_SECRET.length >= 32) return crypto.createHash("sha256").update(process.env.APP_SECRET).digest();
  if (process.env.APP_SECRET) throw new Error("APP_SECRET must be at least 32 characters.");
  if (process.env.NODE_ENV === "production") throw new Error("Set APP_SECRET (32+ characters) in production.");
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const f = path.join(DATA_DIR, "dev-secret.key");
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
  return crypto.createHash("sha256").update(fs.readFileSync(f, "utf8")).digest();
}
const KEY = loadSecret();
// During a key rotation, the old secret still decrypts until `npm run rotate-token-key` re-encrypts everything.
const PREV = process.env.APP_SECRET_PREVIOUS && process.env.APP_SECRET_PREVIOUS.length >= 32 ? crypto.createHash("sha256").update(process.env.APP_SECRET_PREVIOUS).digest() : null;
export function encrypt(text: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const enc = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}
function decryptWith(key: Buffer, blob: string): string {
  const [iv, tag, enc] = blob.split(".").map((s) => Buffer.from(s, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}
export function decrypt(blob: string): string {
  try { return decryptWith(KEY, blob); }
  catch (e) { if (PREV) return decryptWith(PREV, blob); throw e; }
}
/** Stable pseudonym for logs and limits (HMAC with the app secret): never the raw id, email or IP. */
export const pseudonym = (s: string) => crypto.createHmac("sha256", KEY).update(s).digest("hex").slice(0, 24);
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
