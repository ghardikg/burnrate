// Postgres storage. In production this is your Supabase database (DATABASE_URL = the
// connection string from Supabase → Project Settings → Database). Without DATABASE_URL
// (local development) an embedded Postgres (PGlite) stores data in ./data/pg.
// The schema lives in supabase/migrations and is also applied on start-up.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const DATA_DIR = path.resolve(process.env.DATA_DIR ?? "data");
const SCHEMA = fs.readFileSync(path.resolve("supabase/migrations/20261206000000_burnrate.sql"), "utf8");

type Row = Record<string, unknown>;
export interface Db {
  q<T = Row>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Runs `fn` in a transaction (rolled back if it throws). */
  tx<R>(fn: (q: Db["q"]) => Promise<R>): Promise<R>;
}

async function connect(): Promise<Db> {
  if (process.env.DATABASE_URL) {
    const { default: postgres } = await import("postgres");
    const sql = postgres(process.env.DATABASE_URL, { ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : "require", prepare: false, max: 10, onnotice: () => {} });
    const run = (s: typeof sql) => <T>(text: string, params: unknown[] = []) => s.unsafe(text, params as never[]) as unknown as Promise<T[]>;
    await sql.unsafe(SCHEMA);
    return { q: run(sql), tx: (fn) => sql.begin((t) => fn(run(t as unknown as typeof sql))) as never };
  }
  const { PGlite } = await import("@electric-sql/pglite");
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const pg = new PGlite(path.join(DATA_DIR, "pg"));
  await pg.exec(SCHEMA);
  // PGlite runs one query at a time; serialize transactions so they never interleave.
  let chain: Promise<unknown> = Promise.resolve();
  const q = async <T>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows;
  return {
    q,
    tx: (fn) => {
      const p = chain.then(() => pg.transaction((t) => fn(async <T>(text: string, params: unknown[] = []) => (await t.query<T>(text, params)).rows)));
      chain = p.catch(() => {});
      return p;
    },
  };
}

export const db: Db = await connect();
export const one = async <T = Row>(sql: string, params?: unknown[]) => (await db.q<T>(sql, params))[0];

// Secret for encrypting bank access tokens at rest.
function loadSecret(): Buffer {
  if (process.env.APP_SECRET && process.env.APP_SECRET.length >= 32) return crypto.createHash("sha256").update(process.env.APP_SECRET).digest();
  if (process.env.NODE_ENV === "production") throw new Error("Set APP_SECRET (32+ characters) in production.");
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const f = path.join(DATA_DIR, "dev-secret.key");
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
  return crypto.createHash("sha256").update(fs.readFileSync(f, "utf8")).digest();
}
const KEY = loadSecret();
export function encrypt(text: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const enc = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64")).join(".");
}
export function decrypt(blob: string): string {
  const [iv, tag, enc] = blob.split(".").map((s) => Buffer.from(s, "base64"));
  const d = crypto.createDecipheriv("aes-256-gcm", KEY, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}
export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
