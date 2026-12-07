// Sign-in. With SUPABASE_URL + keys set, accounts live in Supabase Auth: it stores passwords,
// sends the confirm and reset emails. Without them (local development) BurnRate checks
// passwords itself. Either way BurnRate keeps its own session cookie on top, which is what
// makes the inactivity lock, wrong-password waits and passkey unlock work.

import { Router, type Request, type Response, type NextFunction } from "express";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  generateRegistrationOptions, verifyRegistrationResponse, generateAuthenticationOptions, verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { db, one, sha256 } from "./db";
import { sendMail, mailConfigured } from "./mail";
import { hit, clientIp } from "./limits";
import { securityEvent } from "./monitor";

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const COOKIE = "br_sid";
const SESSION_DAYS = 30;        // idle timeout
const SESSION_MAX_DAYS = 90;   // absolute lifetime, even if used every day
export const RECENT_AUTH_MS = 10 * 60000;
const IS_PROD = process.env.NODE_ENV === "production";
export const APP_URL = process.env.APP_URL ?? "http://localhost:5173";
/** Origins allowed to call the API with a session cookie (and to use passkeys). */
export const ALLOWED_ORIGINS = new Set([new URL(APP_URL).origin, ...(process.env.EXTRA_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean)]);

// ---------- Supabase Auth ----------
// Accept the URL however it was copied (e.g. ".../rest/v1/" from the Data API page).
const SB_URL = process.env.SUPABASE_URL?.trim().replace(/\/(rest|auth)\/v1\/?$/, "").replace(/\/+$/, ""), SB_ANON = process.env.SUPABASE_ANON_KEY, SB_SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
export const supabaseAuth = !!(SB_URL && SB_ANON && SB_SERVICE);
const opts = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
/** A fresh anon client per call, so one user's sign-in never leaks into another request. */
const anon = (): SupabaseClient => createClient(SB_URL!, SB_ANON!, opts);
const admin = supabaseAuth ? createClient(SB_URL!, SB_SERVICE!, opts) : null;

export interface User { id: string; email: string; pw_hash: string | null; confirmed: boolean; fails: number; lockouts: number; wait_until: number; backup_key: string }
export interface Session { id: string; user_id: string; locked: boolean; challenge: string | null; created_at: number; last_seen: number; auth_at: number | null }
declare module "express-serve-static-core" { interface Request { user?: User; session?: Session } }

async function hashPassword(pw: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString("base64")}$${key.toString("base64")}`;
}
async function checkLocal(pw: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [, s, k] = stored.split("$");
  const key = await scrypt(pw, Buffer.from(s, "base64"), 64);
  return crypto.timingSafeEqual(key, Buffer.from(k, "base64"));
}
/** "ok" | "wrong" | "unconfirmed" */
async function checkPassword(u: User, pw: string): Promise<"ok" | "wrong" | "unconfirmed"> {
  if (!supabaseAuth) return (await checkLocal(pw, u.pw_hash)) ? (u.confirmed ? "ok" : "unconfirmed") : "wrong";
  const { error } = await anon().auth.signInWithPassword({ email: u.email, password: pw });
  if (!error) return "ok";
  if (error.code === "email_not_confirmed") return "unconfirmed";
  if (error.code === "invalid_credentials") return "wrong";
  throw new Error(error.message);
}

function parseCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
export function setSessionCookie(res: Response, token: string | null) {
  const attrs = ["Path=/", "HttpOnly", "SameSite=Lax", IS_PROD ? "Secure" : ""].filter(Boolean);
  res.setHeader("Set-Cookie", token ? `${COOKIE}=${token}; Max-Age=${SESSION_DAYS * 86400}; ${attrs.join("; ")}` : `${COOKIE}=; Max-Age=0; ${attrs.join("; ")}`);
}
async function createSession(res: Response, userId: string) {
  const token = crypto.randomBytes(32).toString("base64url");
  const now = Date.now();
  await db.q("insert into burnrate.sessions (id, user_id, created_at, last_seen, locked, auth_at) values ($1, $2, $3, $4, false, $4)", [sha256(token), userId, now, now]);
  setSessionCookie(res, token);
}
const normEmail = (e: unknown) => String(e ?? "").trim().toLowerCase();
const validEmail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;
const userByEmail = (email: string) => one<User>("select * from burnrate.users where email = $1", [email]);
async function addUser(id: string, email: string, pwHash: string | null, confirmed: boolean) {
  await db.q("insert into burnrate.users (id, email, pw_hash, confirmed, backup_key) values ($1, $2, $3, $4, $5) on conflict (id) do nothing", [id, email, pwHash, confirmed, crypto.randomBytes(32).toString("base64")]);
  await db.q("insert into burnrate.user_state (user_id, version, state) values ($1, 0, '{}'::jsonb) on conflict (user_id) do nothing", [id]);
}

/** Loads the session (if any) on every request. */
export async function loadSession(req: Request, _res: Response, next: NextFunction) {
  try {
    const token = parseCookies(req)[COOKIE];
    if (token) {
      const s = await one<Session>("select * from burnrate.sessions where id = $1", [sha256(token)]);
      if (s && Date.now() - s.last_seen < SESSION_DAYS * 86400000 && Date.now() - Number(s.created_at) < SESSION_MAX_DAYS * 86400000) {
        req.session = s;
        req.user = await one<User>("select * from burnrate.users where id = $1", [s.user_id]);
        if (Date.now() - s.last_seen > 60000) await db.q("update burnrate.sessions set last_seen = $1 where id = $2", [Date.now(), s.id]);
      }
    }
    next();
  } catch (e) { next(e); }
}
/** Signed in AND not locked. */
export function requireUser(req: Request, res: Response, next: NextFunction) {
  if (!req.user || !req.session) {
    void securityEvent("authz_denied", { detail: { route: req.baseUrl + req.path, status: 401 } });
    return res.status(401).json({ error: "Please sign in." });
  }
  if (req.session.locked) return res.status(423).json({ error: "Locked. Enter your password to continue.", locked: true });
  next();
}

// Wrong-password backoff: after 5 wrong tries, wait 30s, then 1m, 2m, 4m… (capped at 1 hour).
function waitSeconds(u: User): number { return Math.max(0, Math.ceil((u.wait_until - Date.now()) / 1000)); }
async function recordFail(u: User): Promise<{ wait: number; left: number }> {
  const fails = u.fails + 1;
  if (fails >= 5) {
    const lockouts = u.lockouts + 1;
    const secs = Math.min(3600, 30 * 2 ** (lockouts - 1));
    await db.q("update burnrate.users set fails = 0, lockouts = $1, wait_until = $2 where id = $3", [lockouts, Date.now() + secs * 1000, u.id]);
    return { wait: secs, left: 0 };
  }
  await db.q("update burnrate.users set fails = $1 where id = $2", [fails, u.id]);
  return { wait: 0, left: 5 - fails };
}
const recordSuccess = (u: User) => db.q("update burnrate.users set fails = 0, lockouts = 0, wait_until = 0 where id = $1", [u.id]);
function fmtWait(s: number) { return s >= 60 ? `${Math.ceil(s / 60)} minute${Math.ceil(s / 60) === 1 ? "" : "s"}` : `${s} seconds`; }

/** True (and a 429 sent) if any of the limits is exceeded. Limits live in the database. */
async function limited(res: Response, checks: [bucket: string, subject: string, max: number, windowSec: number][], message: string): Promise<boolean> {
  for (const [bucket, subject, max, win] of checks) {
    const wait = await hit(bucket, subject, max, win);
    if (wait) {
      void securityEvent("rate_limited", { detail: { route: bucket, limit: max } });
      res.setHeader("Retry-After", String(wait));
      res.status(429).json({ error: message, wait });
      return true;
    }
  }
  return false;
}
/** Marks this session as freshly authenticated (sign-in, unlock, passkey). */
const touchAuth = (sessionId: string) => db.q("update burnrate.sessions set auth_at = $1 where id = $2", [Date.now(), sessionId]);
/** Re-checks the password for sensitive actions (account deletion). */
export async function verifyPassword(u: User, pw: string): Promise<boolean> {
  return (await checkPassword(u, pw)) === "ok";
}

// Local-mode email tokens.
async function issueToken(userId: string, kind: "confirm" | "reset", hours: number): Promise<string> {
  const token = crypto.randomBytes(32).toString("base64url");
  await db.q("delete from burnrate.tokens where user_id = $1 and kind = $2", [userId, kind]);
  await db.q("insert into burnrate.tokens (hash, user_id, kind, expires) values ($1, $2, $3, $4)", [sha256(token), userId, kind, Date.now() + hours * 3600000]);
  return token;
}
async function useToken(token: string, kind: string): Promise<string | null> {
  const row = await one<{ user_id: string; expires: number }>("select * from burnrate.tokens where hash = $1 and kind = $2", [sha256(token), kind]);
  if (!row || row.expires < Date.now()) return null;
  await db.q("delete from burnrate.tokens where hash = $1", [sha256(token)]);
  return row.user_id;
}
const devLink = (link: string) => (!mailConfigured && !IS_PROD ? { devLink: link } : {});
async function sendConfirm(u: { id: string; email: string }): Promise<object> {
  if (supabaseAuth) {
    await anon().auth.resend({ type: "signup", email: u.email, options: { emailRedirectTo: `${APP_URL}/signin?confirm=ok` } });
    return {};
  }
  const token = await issueToken(u.id, "confirm", 48);
  const link = `${APP_URL}/api/auth/confirm?token=${token}`;
  await sendMail(u.email, "Confirm your BurnRate account", "Tap the link to confirm your email and start using BurnRate.", link);
  return devLink(link);
}

// Passkeys are bound to the app's own address, never to whatever Origin a request claims.
function origin(req: Request) { const o = req.get("origin"); return o && ALLOWED_ORIGINS.has(o) ? o : new URL(APP_URL).origin; }
function rpID(req: Request) { return new URL(origin(req)).hostname; }

export const authRouter = Router();
const h = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

authRouter.post("/signup", h(async (req, res) => {
  const email = normEmail(req.body.email), password = String(req.body.password ?? "");
  if (await limited(res, [["signup-ip", clientIp(req), 10, 3600], ["signup-email", email, 5, 3600]], "Too many attempts. Try again later.")) return;
  if (!validEmail(email)) return res.status(400).json({ error: "Enter a valid email address." });
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "Use 8 to 200 characters for your password." });
  const exists = await userByEmail(email);
  if (exists?.confirmed) return res.status(409).json({ error: "There's already an account with this email. Sign in instead." });

  if (supabaseAuth) {
    const { data, error } = await anon().auth.signUp({ email, password, options: { emailRedirectTo: `${APP_URL}/signin?confirm=ok` } });
    if (error) return res.status(error.status === 429 ? 429 : 400).json({ error: error.code === "weak_password" ? "Pick a stronger password." : error.message });
    // Supabase hides whether a confirmed account exists: it returns a user with no identities.
    if (!data.user || data.user.identities?.length === 0) return res.status(409).json({ error: "There's already an account with this email. Sign in instead." });
    await addUser(data.user.id, email, null, !!data.user.email_confirmed_at);
    return res.json({ ok: true, message: data.session ? "Account created. Sign in to start." : "Check your email to confirm your account." });
  }
  // An unconfirmed account keeps its first password: signing up again only re-sends the link,
  // so nobody can set a password on an address they don't control.
  const id = exists?.id ?? crypto.randomUUID();
  if (!exists) await addUser(id, email, await hashPassword(password), false);
  res.json({ ok: true, message: "Check your email to confirm your account.", ...(await sendConfirm({ id, email })) });
}));

authRouter.get("/confirm", h(async (req, res) => {
  const userId = await useToken(String(req.query.token ?? ""), "confirm");
  if (!userId) return res.redirect("/signin?confirm=expired");
  await db.q("update burnrate.users set confirmed = true where id = $1", [userId]);
  res.redirect("/signin?confirm=ok");
}));

authRouter.post("/signin", h(async (req, res) => {
  const email = normEmail(req.body.email), password = String(req.body.password ?? "");
  if (await limited(res, [["signin-ip", clientIp(req), 30, 600], ["signin-email", email, 15, 900]], "Too many attempts. Wait a few minutes and try again.")) return;
  if (!email || !password || password.length > 200) return res.status(400).json({ error: "Enter your email and password." });
  let u = await userByEmail(email);
  if (!u && supabaseAuth) {
    // An account made in the Supabase dashboard: sign in once to learn its id.
    const { data } = await anon().auth.signInWithPassword({ email, password });
    if (data.user) { await addUser(data.user.id, email, null, true); u = await userByEmail(email); }
  }
  if (!u) { void securityEvent("auth_failed", { detail: { reason: "unknown_email" } }); return res.status(401).json({ error: "That email and password don't match an account." }); }
  const wait = waitSeconds(u);
  if (wait) return res.status(429).json({ error: `Too many wrong tries. Wait ${fmtWait(wait)} and try again.`, wait });
  const r = await checkPassword(u, password);
  if (r === "wrong") {
    const f = await recordFail(u);
    void securityEvent("auth_failed", { userId: u.id, detail: { reason: "wrong_password" } });
    return res.status(401).json({ error: f.wait ? `That email and password don't match. Too many tries, so wait ${fmtWait(f.wait)}.` : "That email and password don't match an account.", wait: f.wait || undefined });
  }
  if (r === "unconfirmed") return res.status(403).json({ error: "Check your email to confirm your account. We just sent a new link.", ...(await sendConfirm(u)) });
  if (!u.confirmed) await db.q("update burnrate.users set confirmed = true where id = $1", [u.id]);
  await recordSuccess(u);
  await createSession(res, u.id);
  res.json({ ok: true, email: u.email });
}));

authRouter.post("/forgot", h(async (req, res) => {
  const email = normEmail(req.body.email);
  if (await limited(res, [["forgot-ip", clientIp(req), 5, 3600], ["forgot-email", email, 3, 3600]], "Too many requests. Try again later.")) return;
  let extra = {};
  if (supabaseAuth) {
    if (validEmail(email)) await anon().auth.resetPasswordForEmail(email, { redirectTo: `${APP_URL}/reset` });
  } else {
    const u = await userByEmail(email);
    if (u) {
      const token = await issueToken(u.id, "reset", 1);
      const link = `${APP_URL}/reset?token=${token}`;
      await sendMail(u.email, "Reset your BurnRate password", "Tap the link to choose a new password. It works for 1 hour.", link);
      extra = devLink(link);
    }
  }
  res.json({ ok: true, message: "If that email has an account, a reset link is on its way.", ...extra });
}));

authRouter.post("/reset", h(async (req, res) => {
  if (await limited(res, [["reset-ip", clientIp(req), 10, 3600]], "Too many attempts. Try again later.")) return;
  const password = String(req.body.password ?? "");
  if (password.length < 8 || password.length > 200) return res.status(400).json({ error: "Use 8 to 200 characters." });
  let userId: string | null = null;
  if (supabaseAuth) {
    // The Supabase reset email lands on /reset with a short-lived access token in the URL.
    const { data } = await admin!.auth.getUser(String(req.body.accessToken ?? ""));
    if (data.user) {
      const { error } = await admin!.auth.admin.updateUserById(data.user.id, { password });
      if (error) return res.status(400).json({ error: error.message });
      userId = data.user.id;
      if (!(await one("select id from burnrate.users where id = $1", [userId]))) await addUser(userId, normEmail(data.user.email), null, true);
    }
  } else {
    userId = await useToken(String(req.body.token ?? ""), "reset");
    if (userId) await db.q("update burnrate.users set pw_hash = $1 where id = $2", [await hashPassword(password), userId]);
  }
  if (!userId) return res.status(400).json({ error: "This reset link has expired. Ask for a new one." });
  await db.q("update burnrate.users set confirmed = true, fails = 0, lockouts = 0, wait_until = 0 where id = $1", [userId]);
  await db.q("delete from burnrate.sessions where user_id = $1", [userId]);
  res.json({ ok: true });
}));

/** Removes the person from Supabase Auth too (account deletion). */
export async function deleteAuthUser(id: string) {
  if (admin) { const { error } = await admin.auth.admin.deleteUser(id); if (error && error.status !== 404) throw new Error(error.message); }
}

authRouter.post("/signout", h(async (req, res) => {
  if (req.session) await db.q("delete from burnrate.sessions where id = $1", [req.session.id]);
  setSessionCookie(res, null);
  res.json({ ok: true });
}));

authRouter.get("/me", h(async (req, res) => {
  if (!req.user || !req.session) return res.json({ user: null });
  const passkeys = Number((await one<{ n: number }>("select count(*)::int as n from burnrate.passkeys where user_id = $1", [req.user.id]))?.n ?? 0);
  res.json({ user: { email: req.user.email }, locked: !!req.session.locked, passkeys, wait: waitSeconds(req.user) });
}));

authRouter.post("/lock", h(async (req, res) => {
  if (req.session) await db.q("update burnrate.sessions set locked = true where id = $1", [req.session.id]);
  res.json({ ok: true });
}));

authRouter.post("/unlock", h(async (req, res) => {
  if (!req.user || !req.session) return res.status(401).json({ error: "Please sign in." });
  if (await limited(res, [["unlock", req.user.id, 20, 600]], "Too many attempts. Wait a few minutes.")) return;
  const wait = waitSeconds(req.user);
  if (wait) return res.status(429).json({ error: `Too many wrong tries. Wait ${fmtWait(wait)}.`, wait });
  if ((await checkPassword(req.user, String(req.body.password ?? ""))) !== "ok") {
    const r = await recordFail(req.user);
    void securityEvent("auth_failed", { userId: req.user.id, detail: { reason: "unlock_wrong_password" } });
    return res.status(401).json({ error: r.wait ? `Wrong password. Wait ${fmtWait(r.wait)} before trying again.` : `Wrong password. ${r.left} ${r.left === 1 ? "try" : "tries"} left.`, wait: r.wait || undefined });
  }
  await recordSuccess(req.user);
  await db.q("update burnrate.sessions set locked = false where id = $1", [req.session.id]);
  await touchAuth(req.session.id);
  res.json({ ok: true });
}));

// ---------- passkeys (quick unlock) ----------
type Cred = { id: string; transports: string | null };
authRouter.get("/passkeys", requireUser, h(async (req, res) => {
  res.json({ passkeys: await db.q("select id, name, created_at from burnrate.passkeys where user_id = $1 order by created_at", [req.user!.id]) });
}));
authRouter.delete("/passkeys/:id", requireUser, h(async (req, res) => {
  await db.q("delete from burnrate.passkeys where id = $1 and user_id = $2", [String(req.params.id), req.user!.id]);
  res.json({ ok: true });
}));
authRouter.post("/passkey/register-options", requireUser, h(async (req, res) => {
  const existing = await db.q<Cred>("select id, transports from burnrate.passkeys where user_id = $1", [req.user!.id]);
  const o = await generateRegistrationOptions({
    rpName: "BurnRate", rpID: rpID(req), userName: req.user!.email, userID: new TextEncoder().encode(req.user!.id),
    attestationType: "none", excludeCredentials: existing.map((e) => ({ id: e.id, transports: e.transports ? JSON.parse(e.transports) : undefined })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "required", authenticatorAttachment: "platform" },
  });
  await db.q("update burnrate.sessions set challenge = $1 where id = $2", [o.challenge, req.session!.id]);
  res.json(o);
}));
authRouter.post("/passkey/register", requireUser, h(async (req, res) => {
  try {
    const v = await verifyRegistrationResponse({ response: req.body.response, expectedChallenge: req.session!.challenge ?? "", expectedOrigin: origin(req), expectedRPID: rpID(req), requireUserVerification: true });
    if (!v.verified) return res.status(400).json({ error: "Couldn't set up the passkey." });
    const c = v.registrationInfo.credential;
    await db.q("insert into burnrate.passkeys (id, user_id, public_key, counter, transports, name) values ($1, $2, $3, $4, $5, $6) on conflict (id) do update set public_key = excluded.public_key, counter = excluded.counter",
      [c.id, req.user!.id, Buffer.from(c.publicKey), c.counter, JSON.stringify(c.transports ?? []), String(req.body.name ?? "This device").slice(0, 60)]);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  } finally {
    await db.q("update burnrate.sessions set challenge = null where id = $1", [req.session!.id]);
  }
}));
authRouter.post("/passkey/unlock-options", h(async (req, res) => {
  if (!req.user || !req.session) return res.status(401).json({ error: "Please sign in." });
  const creds = await db.q<Cred>("select id, transports from burnrate.passkeys where user_id = $1", [req.user.id]);
  if (!creds.length) return res.status(400).json({ error: "No passkey set up on this account." });
  const o = await generateAuthenticationOptions({ rpID: rpID(req), userVerification: "required", allowCredentials: creds.map((c) => ({ id: c.id, transports: c.transports ? JSON.parse(c.transports) : undefined })) });
  await db.q("update burnrate.sessions set challenge = $1 where id = $2", [o.challenge, req.session.id]);
  res.json(o);
}));
authRouter.post("/passkey/unlock", h(async (req, res) => {
  if (!req.user || !req.session) return res.status(401).json({ error: "Please sign in." });
  if (await limited(res, [["passkey-unlock", req.user.id, 20, 600]], "Too many attempts. Wait a few minutes.")) return;
  const resp = req.body.response;
  const row = await one<{ id: string; public_key: Uint8Array; counter: number; transports: string | null }>("select * from burnrate.passkeys where id = $1 and user_id = $2", [String(resp?.id ?? ""), req.user.id]);
  try {
    if (!row) throw new Error("That passkey isn't on this account.");
    const v = await verifyAuthenticationResponse({
      response: resp, expectedChallenge: req.session.challenge ?? "", expectedOrigin: origin(req), expectedRPID: rpID(req), requireUserVerification: true,
      credential: { id: row.id, publicKey: new Uint8Array(row.public_key), counter: row.counter, transports: row.transports ? JSON.parse(row.transports) : undefined },
    });
    if (!v.verified) throw new Error("Passkey check failed.");
    await db.q("update burnrate.passkeys set counter = $1 where id = $2", [v.authenticationInfo.newCounter, row.id]);
    await db.q("update burnrate.sessions set locked = false where id = $1", [req.session.id]);
    await touchAuth(req.session.id);
    await recordSuccess(req.user);
    res.json({ ok: true });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  } finally {
    await db.q("update burnrate.sessions set challenge = null where id = $1", [req.session.id]);
  }
}));
