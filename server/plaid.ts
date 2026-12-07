// Bank connections through Plaid. BurnRate never sees bank logins: the user signs in
// inside Plaid Link and we only receive an access token, stored encrypted (AES-256-GCM, APP_SECRET)
// and only ever decrypted on the server for a Plaid call. It is never sent to the browser or logged.
//
// Lifecycle of a connection (burnrate.plaid_items.status):
//   ok | login_required | error   → syncs run (one at a time per connection, via sync_lease)
//   revoked_by_user               → the person revoked access at their bank/Plaid; no syncs
//   removing                      → being disconnected; no syncs, webhooks ignored
// A sync writes its data in the same transaction that re-checks the connection, so a sync that
// was already running when someone disconnected can never put the data back.

import { Router } from "express";
import crypto from "node:crypto";
import { Configuration, PlaidApi, PlaidEnvironments, Products, CountryCode, RecurringTransactionFrequency, TransactionStreamStatus, type Transaction, type AccountBase, type TransactionStream } from "plaid/legacy";
import { decodeProtectedHeader, importJWK, jwtVerify, type JWK } from "jose";
import { db, one, encrypt, decrypt, sha256, pseudonym } from "./db";
import { requireUser } from "./auth";
import { applyActions, loadState, GuardFailed } from "./state";
import { limit, hit } from "./limits";
import { securityEvent, logError } from "./monitor";
import type { Account, AccountType, Period } from "../shared/types";
import { aboutFromBank } from "../shared/categorize";
import type { IncomingTxn, Action } from "../shared/reducer";
import { defaultSpendable } from "../shared/reducer";

type PlaidClient = Pick<PlaidApi, "accountsGet" | "liabilitiesGet" | "transactionsSync" | "transactionsRecurringGet" | "itemRemove" | "linkTokenCreate" | "itemPublicTokenExchange" | "webhookVerificationKeyGet">;

const CLIENT_ID = process.env.PLAID_CLIENT_ID, SECRET = process.env.PLAID_SECRET;
export const PLAID_ENV = (process.env.PLAID_ENV ?? "sandbox") as keyof typeof PlaidEnvironments;
let client: PlaidClient | null = CLIENT_ID && SECRET
  ? new PlaidApi(new Configuration({ basePath: PlaidEnvironments[PLAID_ENV], baseOptions: { headers: { "PLAID-CLIENT-ID": CLIENT_ID, "PLAID-SECRET": SECRET } } }))
  : null;
export const plaidEnabled = () => !!client;
/** Tests only: swap in a fake Plaid. */
export function setPlaidClientForTests(c: PlaidClient | null) { client = c; keyCache.clear(); }

const NO_SYNC = ["removing", "revoked_by_user"];
const LEASE_MS = 2 * 60000;
interface Item { id: string; user_id: string; access_token: string; plaid_item_id: string | null; cursor: string | null; institution: string | null; status: string; error: string | null; last_sync: number | null }

const cents = (n: number | null | undefined) => (n === null || n === undefined ? undefined : Math.round(n * 100));
function mapType(a: AccountBase): AccountType {
  if (a.type === "credit") return "credit";
  if (a.type === "loan") return "loan";
  if (a.type === "investment") return "investment";
  if (a.type === "depository") return a.subtype === "savings" || a.subtype === "cd" || a.subtype === "money market" ? "savings" : "checking";
  return "checking";
}
export function plaidErr(e: unknown): { code?: string; message: string } {
  const d = (e as { response?: { data?: { error_code?: string; error_message?: string } } }).response?.data;
  return { code: d?.error_code, message: d?.error_message ?? (e as Error).message };
}

export interface SyncResult { added: number; status: string }

/**
 * Pulls accounts, card statements and new transactions for one connection. `full` re-downloads all
 * history (safe to repeat: transactions are matched by Plaid's id). Returns "busy" if another sync of
 * the same connection is running, "removed" if it was disconnected meanwhile.
 */
export async function syncItem(itemId: string, full = false): Promise<SyncResult> {
  if (!client) throw new Error("Bank connections aren't set up on this server.");
  const now = Date.now();
  const [item] = await db.q<Item>(
    "update burnrate.plaid_items set sync_lease = $1 where id = $2 and sync_lease < $3 and status <> all($4::text[]) returning *",
    [now + LEASE_MS, itemId, now, NO_SYNC],
  );
  if (!item) {
    const cur = await one<{ status: string }>("select status from burnrate.plaid_items where id = $1", [itemId]);
    return { added: 0, status: !cur ? "removed" : NO_SYNC.includes(cur.status) ? cur.status : "busy" };
  }
  try {
    const access_token = decrypt(item.access_token);
    const accRes = await client.accountsGet({ access_token });
    const liab = await client.liabilitiesGet({ access_token }).then((r) => r.data.liabilities.credit ?? [], () => []);
    const { state } = await loadState(item.user_id);
    const accounts: Account[] = accRes.data.accounts.map((a) => {
      const type = mapType(a);
      const id = "pl_" + a.account_id;
      const existing = state.accounts.find((x) => x.id === id);
      const card = liab.find((c) => c.account_id === a.account_id);
      const purchaseApr = card?.aprs?.find((x) => x.apr_type === "purchase_apr") ?? card?.aprs?.[0];
      const st = card ? {
        ...(card.last_statement_balance != null ? { statementBalance: { value: cents(card.last_statement_balance)!, source: "bank" as const } } : {}),
        ...(card.last_statement_issue_date ? { statementDate: { value: card.last_statement_issue_date, source: "bank" as const } } : {}),
        ...(card.next_payment_due_date ? { dueDate: { value: card.next_payment_due_date, source: "bank" as const } } : {}),
        ...(card.minimum_payment_amount != null ? { minimumPayment: { value: cents(card.minimum_payment_amount)!, source: "bank" as const } } : {}),
        ...(purchaseApr ? { apr: { value: purchaseApr.apr_percentage, source: "bank" as const } } : {}),
      } : undefined;
      return {
        id, name: existing?.name ?? a.official_name ?? a.name, type, mask: a.mask ?? undefined, institution: item.institution ?? undefined,
        balance: cents(a.balances.current) ?? 0, balanceMode: "reported", available: cents(a.balances.available),
        creditLimit: cents(a.balances.limit), spendable: existing?.spendable ?? defaultSpendable(type), source: "plaid",
        plaidAccountId: a.account_id, itemId: item.id, statement: st, balanceAsOf: new Date().toISOString(),
      } satisfies Account;
    });
    const actions: Action[] = [{ type: "upsertAccounts", accounts }];
    let cursor = full ? undefined : item.cursor ?? undefined;
    const added: Transaction[] = [], removed: string[] = [];
    for (let page = 0; page < 50; page++) {
      const r = await client.transactionsSync({ access_token, cursor, count: 500 });
      added.push(...r.data.added, ...r.data.modified);
      removed.push(...r.data.removed.map((x) => x.transaction_id));
      cursor = r.data.next_cursor;
      if (!r.data.has_more) break;
    }
    const known = new Set(accounts.map((a) => a.plaidAccountId));
    const txns: IncomingTxn[] = added.filter((t) => known.has(t.account_id)).map((t) => ({
      externalId: t.transaction_id, pendingExternalId: t.pending_transaction_id ?? undefined, accountId: "pl_" + t.account_id,
      date: t.authorized_date && t.pending ? t.authorized_date : t.date, amount: -Math.round(t.amount * 100), // Plaid: positive = money out
      rawName: t.original_description ?? t.name, pending: t.pending, bankCategory: t.personal_finance_category?.detailed ?? t.personal_finance_category?.primary,
      source: "plaid", merchantName: t.merchant_name ?? undefined,
      about: aboutFromBank(t.personal_finance_category?.primary, t.personal_finance_category?.detailed),
    }));
    // posted rows after pending ones so pending→posted merging sees the hold first
    txns.sort((a, b) => Number(a.pending === false) - Number(b.pending === false) || a.date.localeCompare(b.date));
    actions.push({ type: "ingest", txns, removedExternalIds: removed, now: new Date().toISOString() });
    // Regular payments as Plaid sees them (needs the Recurring Transactions product; optional).
    const repeats = await recurringStreams(access_token);
    if (repeats) actions.push({ type: "markRepeats", byExternalId: repeats });
    // Write the data and the new cursor together, only if the connection is still active.
    await applyActions(item.user_id, actions, async (q) => (await q(
      "update burnrate.plaid_items set cursor = $1, status = 'ok', error = null, last_sync = $2, sync_lease = 0 where id = $3 and status <> all($4::text[]) returning id",
      [cursor ?? null, Date.now(), item.id, NO_SYNC],
    )).length === 1);
    return { added: txns.length, status: "ok" };
  } catch (e) {
    if (e instanceof GuardFailed) return { added: 0, status: "removed" };
    const err = plaidErr(e);
    const status = err.code === "ITEM_LOGIN_REQUIRED" || err.code === "PENDING_EXPIRATION" || err.code === "PENDING_DISCONNECT" ? "login_required" : "error";
    await db.q("update burnrate.plaid_items set status = $1, error = $2, sync_lease = 0 where id = $3 and status <> all($4::text[])", [status, err.code ? `${err.code}: ${err.message}`.slice(0, 300) : "Couldn't reach the bank.", item.id, NO_SYNC]);
    void securityEvent("sync_failed", { userId: item.user_id, detail: { code: err.code ?? "unknown", item: pseudonym(item.id) } });
    return { added: 0, status };
  }
}

const FREQ: Partial<Record<RecurringTransactionFrequency, Period>> = {
  [RecurringTransactionFrequency.Weekly]: "weekly", [RecurringTransactionFrequency.Biweekly]: "biweekly",
  [RecurringTransactionFrequency.SemiMonthly]: "semimonthly", [RecurringTransactionFrequency.Monthly]: "monthly",
  [RecurringTransactionFrequency.Annually]: "yearly",
};
async function recurringStreams(access_token: string): Promise<Record<string, Period | null> | null> {
  if (!client) return null;
  try {
    const r = await client.transactionsRecurringGet({ access_token });
    const out: Record<string, Period | null> = {};
    const add = (s: TransactionStream) => {
      const p = s.status === TransactionStreamStatus.Tombstoned ? undefined : FREQ[s.frequency];
      for (const id of s.transaction_ids) out[id] = p ?? null;
    };
    r.data.outflow_streams.forEach(add);
    r.data.inflow_streams.forEach(add);
    return out;
  } catch { return null; }
}

// ---------- revocation (/item/remove), with a retry queue ----------

/**
 * Calls Plaid /item/remove. If it fails, the encrypted token goes into burnrate.plaid_revocations
 * and is retried until Plaid confirms, so a failed revocation is never lost.
 */
async function revoke(encToken: string, userId: string, reason: "disconnect" | "account_deletion"): Promise<"revoked" | "queued"> {
  try {
    if (!client) throw Object.assign(new Error("Plaid isn't configured"), { response: { data: { error_code: "NOT_CONFIGURED" } } });
    await client.itemRemove({ access_token: decrypt(encToken) });
    return "revoked";
  } catch (e) {
    const err = plaidErr(e);
    if (err.code === "ITEM_NOT_FOUND") return "revoked"; // already removed at Plaid
    await db.q(
      "insert into burnrate.plaid_revocations (id, access_token, user_hash, reason, attempts, last_error, created_at, next_try) values ($1, $2, $3, $4, 1, $5, $6, $7)",
      [crypto.randomUUID(), encToken, pseudonym(userId), reason, err.code ?? "network", Date.now(), Date.now() + 60000],
    );
    void securityEvent("revocation_failed", { userId, detail: { code: err.code ?? "network", reason } });
    return "queued";
  }
}

/** Retries queued revocations that are due (or all of one user's, when `userId` is given). */
export async function retryRevocations(userId?: string): Promise<{ revoked: number; pending: number }> {
  const now = Date.now();
  const rows = userId
    ? await db.q<{ id: string; access_token: string; attempts: number; user_hash: string }>("update burnrate.plaid_revocations set next_try = $1 where user_hash = $2 returning *", [now + 5 * 60000, pseudonym(userId)])
    : await db.q<{ id: string; access_token: string; attempts: number; user_hash: string }>("update burnrate.plaid_revocations set next_try = $1 where next_try < $2 returning *", [now + 5 * 60000, now]);
  let revoked = 0;
  for (const r of rows) {
    let done = false;
    try {
      if (!client) throw new Error("Plaid isn't configured");
      await client.itemRemove({ access_token: decrypt(r.access_token) });
      done = true;
    } catch (e) {
      const err = plaidErr(e);
      if (err.code === "ITEM_NOT_FOUND") done = true;
      else {
        const attempts = r.attempts + 1;
        await db.q("update burnrate.plaid_revocations set attempts = $1, last_error = $2, next_try = $3 where id = $4",
          [attempts, err.code ?? "network", now + Math.min(6 * 3600000, 60000 * 2 ** attempts), r.id]);
        void securityEvent("revocation_failed", { detail: { code: err.code ?? "network", attempts } });
      }
    }
    if (done) {
      revoked++;
      await db.q("delete from burnrate.plaid_revocations where id = $1", [r.id]);
      void securityEvent("revocation_retried", { detail: { attempts: r.attempts + 1 } });
    }
  }
  const pending = userId
    ? Number((await one<{ n: number }>("select count(*)::int as n from burnrate.plaid_revocations where user_hash = $1", [pseudonym(userId)]))?.n ?? 0)
    : Number((await one<{ n: number }>("select count(*)::int as n from burnrate.plaid_revocations"))?.n ?? 0);
  return { revoked, pending };
}

/**
 * Disconnects one bank: stops syncing at once, revokes the Item at Plaid (/item/remove), and removes
 * that bank's accounts and their transactions from BurnRate. Safe to call again after a failure.
 */
export async function disconnectItem(userId: string, itemId: string): Promise<{ found: boolean; revoked: boolean }> {
  const [item] = await db.q<Item>("update burnrate.plaid_items set status = 'removing', sync_lease = 0 where id = $1 and user_id = $2 returning *", [itemId, userId]);
  if (!item) return { found: false, revoked: false };
  const result = await revoke(item.access_token, userId, "disconnect");
  const { state } = await loadState(userId);
  const ids = state.accounts.filter((a) => a.itemId === item.id).map((a) => a.id);
  if (ids.length) await applyActions(userId, ids.map((id) => ({ type: "removeAccount", id })));
  await db.q("delete from burnrate.plaid_items where id = $1 and user_id = $2", [item.id, userId]);
  return { found: true, revoked: result === "revoked" };
}

/** Account deletion: revoke every connection (queueing failures for retry) and drop the rows. */
export async function removeAllItems(userId: string): Promise<{ revoked: number; queued: number }> {
  const items = await db.q<Item>("update burnrate.plaid_items set status = 'removing', sync_lease = 0 where user_id = $1 returning *", [userId]);
  let revoked = 0, queued = 0;
  for (const it of items) ((await revoke(it.access_token, userId, "account_deletion")) === "revoked" ? revoked++ : queued++);
  await db.q("delete from burnrate.plaid_items where user_id = $1", [userId]);
  return { revoked, queued };
}

export const plaidRouter = Router();

plaidRouter.get("/status", requireUser, async (req, res) => {
  const items = await db.q("select id, institution, status, error, last_sync from burnrate.plaid_items where user_id = $1 order by institution", [req.user!.id]);
  const pending = Number((await one<{ n: number }>("select count(*)::int as n from burnrate.plaid_revocations where user_hash = $1", [pseudonym(req.user!.id)]))?.n ?? 0);
  res.json({ enabled: plaidEnabled(), env: PLAID_ENV, items, pendingRevocations: pending });
});

plaidRouter.post("/link-token", requireUser, limit("plaid-link", 20, 3600), async (req, res) => {
  if (!client) return res.status(400).json({ error: "Bank connections aren't set up on this server yet." });
  const itemId = typeof req.body.itemId === "string" ? req.body.itemId : undefined;
  const item = itemId ? await one<Item>("select * from burnrate.plaid_items where id = $1 and user_id = $2 and status <> 'removing'", [itemId, req.user!.id]) : undefined;
  if (itemId && !item) return res.status(404).json({ error: "Not found" });
  try {
    const create = (withLiabilities: boolean) => client!.linkTokenCreate({
      user: { client_user_id: sha256(req.user!.id).slice(0, 32) }, client_name: "BurnRate", language: "en", country_codes: [CountryCode.Us],
      ...(item ? { access_token: decrypt(item.access_token) } : { products: [Products.Transactions], ...(withLiabilities ? { optional_products: [Products.Liabilities] } : {}), transactions: { days_requested: 730 } }),
      ...(process.env.PLAID_WEBHOOK_URL ? { webhook: process.env.PLAID_WEBHOOK_URL } : {}),
      ...(process.env.PLAID_REDIRECT_URI ? { redirect_uri: process.env.PLAID_REDIRECT_URI } : {}),
    });
    // A new Production account may not have Liabilities (card due dates) approved yet: connect without it.
    const r = await create(true).catch((e) => {
      if (!item && /PRODUCT/i.test(plaidErr(e).code ?? "")) return create(false);
      throw e;
    });
    res.json({ link_token: r.data.link_token });
  } catch (e) { logError("plaid link-token", e); res.status(502).json({ error: "Couldn't start the bank connection. Try again." }); }
});

plaidRouter.post("/exchange", requireUser, limit("plaid-exchange", 10, 3600), async (req, res) => {
  if (!client) return res.status(400).json({ error: "Bank connections aren't set up." });
  const publicToken = String(req.body.public_token ?? "");
  if (!/^public-[a-z]+-[\w-]{8,100}$/.test(publicToken)) return res.status(400).json({ error: "Bad request." });
  try {
    const r = await client.itemPublicTokenExchange({ public_token: publicToken });
    const id = crypto.randomUUID();
    const institution = String(req.body.institution ?? "Bank").replace(/[\u0000-\u001f<>]/g, "").slice(0, 80) || "Bank";
    await db.q("insert into burnrate.plaid_items (id, user_id, access_token, plaid_item_id, institution) values ($1, $2, $3, $4, $5)", [id, req.user!.id, encrypt(r.data.access_token), r.data.item_id, institution]);
    res.json(await syncItem(id));
  } catch (e) { logError("plaid exchange", e); res.status(502).json({ error: "Couldn't finish connecting the bank. Try again." }); }
});

plaidRouter.post("/reconnected", requireUser, limit("plaid-reconnected", 10, 3600), async (req, res) => {
  const [item] = await db.q<Item>("update burnrate.plaid_items set status = 'ok', error = null where id = $1 and user_id = $2 and status <> 'removing' returning id", [String(req.body.itemId ?? ""), req.user!.id]);
  if (!item) return res.status(404).json({ error: "Not found" });
  res.json(await syncItem(item.id));
});

plaidRouter.post("/sync", requireUser, limit("plaid-sync", 6, 600, "user", "You've synced a lot just now. Try again in a few minutes."), async (req, res, next) => {
  try {
    const full = req.body.full === true;
    if (full) {
      const wait = await hit("plaid-full", req.user!.id, 3, 86400);
      if (wait) return res.status(429).json({ error: "Full re-downloads are limited to 3 a day.", wait });
    }
    const items = await db.q<{ id: string }>("select id from burnrate.plaid_items where user_id = $1", [req.user!.id]);
    const results = [];
    for (const it of items) results.push({ id: it.id, ...(await syncItem(it.id, full)) });
    res.json({ results });
  } catch (e) { next(e); }
});

plaidRouter.post("/remove", requireUser, limit("plaid-remove", 20, 3600), async (req, res, next) => {
  try {
    const r = await disconnectItem(req.user!.id, String(req.body.itemId ?? ""));
    if (!r.found) return res.status(404).json({ error: "Not found" });
    res.json({ ok: true, revoked: r.revoked });
  } catch (e) { next(e); }
});

plaidRouter.post("/revocations/retry", requireUser, limit("plaid-revoke-retry", 10, 3600), async (req, res, next) => {
  try { res.json(await retryRevocations(req.user!.id)); } catch (e) { next(e); }
});

// ---------- webhooks ----------
// Verified as Plaid documents it: the Plaid-Verification header is an ES256 JWT whose key comes from
// /webhook_verification_key/get (by kid, refusing expired keys), issued no more than 5 minutes ago,
// whose request_body_sha256 claim matches the raw body.
const keyCache = new Map<string, JWK>();
async function verifyWebhook(rawBody: string, token: string | undefined): Promise<boolean> {
  if (!client || !token) return false;
  try {
    const { kid, alg } = decodeProtectedHeader(token);
    if (alg !== "ES256" || !kid) return false;
    let jwk = keyCache.get(kid);
    if (!jwk) {
      const key = (await client.webhookVerificationKeyGet({ key_id: kid })).data.key as unknown as JWK & { expired_at?: number | null };
      if (key.expired_at) return false;
      jwk = key;
      keyCache.set(kid, jwk);
    }
    const { payload } = await jwtVerify(token, await importJWK(jwk, "ES256"), { maxTokenAge: "5 min", algorithms: ["ES256"] });
    const want = crypto.createHash("sha256").update(rawBody).digest("hex");
    return typeof payload.request_body_sha256 === "string" && payload.request_body_sha256.length === want.length
      && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(payload.request_body_sha256));
  } catch { return false; }
}

/** Verifies, de-duplicates and acknowledges quickly; the actual work runs after the response. */
export async function handleWebhook(rawBody: string, header: string | undefined): Promise<{ status: number; work?: Promise<void> }> {
  if (!(await verifyWebhook(rawBody, header))) {
    void securityEvent("webhook_invalid");
    return { status: 401 };
  }
  // Exact replays of the same signed message are acknowledged and ignored. Repeat deliveries are
  // also harmless: syncs are cursor-based, idempotent and one-at-a-time per connection.
  const now = Date.now();
  await db.q("delete from burnrate.webhook_events where received_at < $1", [now - 15 * 60000]);
  const fresh = await db.q("insert into burnrate.webhook_events (body_hash, received_at) values ($1, $2) on conflict do nothing returning body_hash", [sha256(header!), now]);
  if (!fresh.length) { void securityEvent("webhook_duplicate"); return { status: 200 }; }
  let body: { webhook_type?: string; webhook_code?: string; item_id?: string; error?: { error_code?: string } };
  try { body = JSON.parse(rawBody); } catch { return { status: 400 }; }
  return { status: 200, work: processWebhook(body).catch((e) => logError("plaid webhook", e)) };
}

async function processWebhook(body: { webhook_type?: string; webhook_code?: string; item_id?: string; error?: { error_code?: string } }) {
  if (typeof body.item_id !== "string") return;
  const items = await db.q<Item>("select id, user_id, status from burnrate.plaid_items where plaid_item_id = $1", [body.item_id]);
  if (!items.length) { void securityEvent("webhook_unknown_item", { detail: { code: body.webhook_code ?? "" } }); return; }
  const type = body.webhook_type, code = body.webhook_code ?? "";
  for (const it of items) {
    if (it.status === "removing") continue;
    const setStatus = (s: string) => db.q("update burnrate.plaid_items set status = $1 where id = $2 and status <> 'removing'", [s, it.id]);
    if (type === "TRANSACTIONS" && ["SYNC_UPDATES_AVAILABLE", "DEFAULT_UPDATE", "INITIAL_UPDATE", "HISTORICAL_UPDATE", "RECURRING_TRANSACTIONS_UPDATE"].includes(code)) {
      if (it.status !== "revoked_by_user") await syncItem(it.id);
    } else if (type === "ITEM" && (code === "USER_PERMISSION_REVOKED" || code === "USER_ACCOUNT_REVOKED")) {
      await setStatus("revoked_by_user");
    } else if (type === "ITEM" && (code === "PENDING_EXPIRATION" || code === "PENDING_DISCONNECT" || (code === "ERROR" && body.error?.error_code === "ITEM_LOGIN_REQUIRED"))) {
      await setStatus("login_required");
    } else if (type === "ITEM" && code === "ERROR") {
      await setStatus("error");
    } else if (type === "ITEM" && code === "LOGIN_REPAIRED") {
      await setStatus("ok");
    }
  }
}
