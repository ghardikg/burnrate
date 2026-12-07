// Bank connections through Plaid. BurnRate never sees bank logins: the user signs in
// inside Plaid Link and we only receive an access token, stored encrypted.

import { Router } from "express";
import crypto from "node:crypto";
import { Configuration, PlaidApi, PlaidEnvironments, Products, CountryCode, RecurringTransactionFrequency, TransactionStreamStatus, type Transaction, type AccountBase, type TransactionStream } from "plaid/legacy";
import { decodeProtectedHeader, importJWK, jwtVerify, type JWK } from "jose";
import { db, one, encrypt, decrypt, sha256 } from "./db";
import { requireUser } from "./auth";
import { applyActions, loadState } from "./state";
import type { Account, AccountType, Period } from "../shared/types";
import { aboutFromBank } from "../shared/categorize";
import type { IncomingTxn, Action } from "../shared/reducer";
import { defaultSpendable } from "../shared/reducer";

const CLIENT_ID = process.env.PLAID_CLIENT_ID, SECRET = process.env.PLAID_SECRET;
export const plaidEnabled = !!(CLIENT_ID && SECRET);
const ENV = (process.env.PLAID_ENV ?? "sandbox") as keyof typeof PlaidEnvironments;
const client = plaidEnabled ? new PlaidApi(new Configuration({ basePath: PlaidEnvironments[ENV], baseOptions: { headers: { "PLAID-CLIENT-ID": CLIENT_ID!, "PLAID-SECRET": SECRET! } } })) : null;

interface Item { id: string; user_id: string; access_token: string; cursor: string | null; institution: string | null; status: string; error: string | null; last_sync: number | null }

const cents = (n: number | null | undefined) => (n === null || n === undefined ? undefined : Math.round(n * 100));
function mapType(a: AccountBase): AccountType {
  if (a.type === "credit") return "credit";
  if (a.type === "loan") return "loan";
  if (a.type === "investment") return "investment";
  if (a.type === "depository") return a.subtype === "savings" || a.subtype === "cd" || a.subtype === "money market" ? "savings" : "checking";
  return "checking";
}
function plaidErr(e: unknown): { code?: string; message: string } {
  const d = (e as { response?: { data?: { error_code?: string; error_message?: string } } }).response?.data;
  return { code: d?.error_code, message: d?.error_message ?? (e as Error).message };
}

/** Pull accounts, card statements and new transactions for one item. `full` re-downloads all history. */
export async function syncItem(item: Item, full = false): Promise<{ added: number; status: string }> {
  if (!client) throw new Error("Bank connections aren't set up on this server.");
  const access_token = decrypt(item.access_token);
  try {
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
    // Regular payments (subscriptions, bills, paychecks) as Plaid sees them. Needs the
    // Recurring Transactions product; if it isn't enabled, BurnRate's own detection still runs.
    const repeats = await recurringStreams(access_token);
    if (repeats) actions.push({ type: "markRepeats", byExternalId: repeats });
    await applyActions(item.user_id, actions);
    await db.q("update burnrate.plaid_items set cursor = $1, status = 'ok', error = null, last_sync = $2 where id = $3", [cursor ?? null, Date.now(), item.id]);
    return { added: txns.length, status: "ok" };
  } catch (e) {
    const err = plaidErr(e);
    const status = err.code === "ITEM_LOGIN_REQUIRED" || err.code === "PENDING_EXPIRATION" || err.code === "PENDING_DISCONNECT" ? "login_required" : "error";
    await db.q("update burnrate.plaid_items set status = $1, error = $2 where id = $3", [status, err.message, item.id]);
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

export async function removeAllItems(userId: string) {
  const items = await db.q<Item>("select * from burnrate.plaid_items where user_id = $1", [userId]);
  for (const it of items) { try { await client?.itemRemove({ access_token: decrypt(it.access_token) }); } catch { /* already gone */ } }
  await db.q("delete from burnrate.plaid_items where user_id = $1", [userId]);
}

export const plaidRouter = Router();

plaidRouter.get("/status", requireUser, async (req, res) => {
  const items = await db.q("select id, institution, status, error, last_sync from burnrate.plaid_items where user_id = $1", [req.user!.id]);
  res.json({ enabled: plaidEnabled, env: ENV, items });
});

plaidRouter.post("/link-token", requireUser, async (req, res) => {
  if (!client) return res.status(400).json({ error: "Bank connections aren't set up on this server yet. Add PLAID_CLIENT_ID and PLAID_SECRET." });
  const itemId = req.body.itemId as string | undefined;
  const item = itemId ? await one<Item>("select * from burnrate.plaid_items where id = $1 and user_id = $2", [itemId, req.user!.id]) : undefined;
  try {
    const create = (withLiabilities: boolean) => client!.linkTokenCreate({
      user: { client_user_id: sha256(req.user!.id).slice(0, 32) }, client_name: "BurnRate", language: "en", country_codes: [CountryCode.Us],
      ...(item ? { access_token: decrypt(item.access_token) } : { products: [Products.Transactions], ...(withLiabilities ? { optional_products: [Products.Liabilities] } : {}), transactions: { days_requested: 730 } }),
      ...(process.env.PLAID_WEBHOOK_URL ? { webhook: process.env.PLAID_WEBHOOK_URL } : {}),
    });
    // A new Production account may not have Liabilities (card due dates) approved yet: connect without it.
    const r = await create(true).catch((e) => {
      if (!item && /PRODUCT/i.test(plaidErr(e).code ?? "")) return create(false);
      throw e;
    });
    res.json({ link_token: r.data.link_token });
  } catch (e) { res.status(500).json({ error: plaidErr(e).message }); }
});

plaidRouter.post("/exchange", requireUser, async (req, res) => {
  if (!client) return res.status(400).json({ error: "Bank connections aren't set up." });
  try {
    const r = await client.itemPublicTokenExchange({ public_token: String(req.body.public_token) });
    const id = crypto.randomUUID();
    await db.q("insert into burnrate.plaid_items (id, user_id, access_token, plaid_item_id, institution) values ($1, $2, $3, $4, $5)", [id, req.user!.id, encrypt(r.data.access_token), r.data.item_id, String(req.body.institution ?? "Bank").slice(0, 80)]);
    const item = (await one<Item>("select * from burnrate.plaid_items where id = $1", [id]))!;
    res.json(await syncItem(item));
  } catch (e) { res.status(500).json({ error: plaidErr(e).message }); }
});

plaidRouter.post("/reconnected", requireUser, async (req, res) => {
  const item = await one<Item>("select * from burnrate.plaid_items where id = $1 and user_id = $2", [String(req.body.itemId), req.user!.id]);
  if (!item) return res.status(404).json({ error: "Not found" });
  await db.q("update burnrate.plaid_items set status = 'ok', error = null where id = $1", [item.id]);
  res.json(await syncItem(item));
});

plaidRouter.post("/sync", requireUser, async (req, res) => {
  const items = await db.q<Item>("select * from burnrate.plaid_items where user_id = $1", [req.user!.id]);
  const results = [];
  for (const it of items) results.push({ id: it.id, ...(await syncItem(it, !!req.body.full)) });
  res.json({ results });
});

plaidRouter.post("/remove", requireUser, async (req, res) => {
  const item = await one<Item>("select * from burnrate.plaid_items where id = $1 and user_id = $2", [String(req.body.itemId), req.user!.id]);
  if (!item) return res.status(404).json({ error: "Not found" });
  try { await client?.itemRemove({ access_token: decrypt(item.access_token) }); } catch { /* ignore */ }
  await db.q("delete from burnrate.plaid_items where id = $1", [item.id]);
  const { state } = await loadState(req.user!.id);
  const ids = state.accounts.filter((a) => a.itemId === item.id).map((a) => a.id);
  if (ids.length) await applyActions(req.user!.id, ids.map((id) => ({ type: "removeAccount", id })));
  res.json({ ok: true });
});

// ---------- webhooks (verified with Plaid's signing key) ----------
const keyCache = new Map<string, JWK>();
async function verifyWebhook(rawBody: string, token: string | undefined): Promise<boolean> {
  if (!client || !token) return false;
  try {
    const { kid, alg } = decodeProtectedHeader(token);
    if (alg !== "ES256" || !kid) return false;
    let jwk = keyCache.get(kid);
    if (!jwk) { jwk = (await client.webhookVerificationKeyGet({ key_id: kid })).data.key as unknown as JWK; keyCache.set(kid, jwk); }
    const { payload } = await jwtVerify(token, await importJWK(jwk, "ES256"), { maxTokenAge: "5 min" });
    const want = crypto.createHash("sha256").update(rawBody).digest("hex");
    return typeof payload.request_body_sha256 === "string" && crypto.timingSafeEqual(Buffer.from(want), Buffer.from(payload.request_body_sha256));
  } catch { return false; }
}
export async function handleWebhook(rawBody: string, header: string | undefined): Promise<number> {
  if (!(await verifyWebhook(rawBody, header))) return 401;
  const body = JSON.parse(rawBody) as { webhook_type: string; webhook_code: string; item_id: string };
  const items = await db.q<Item>("select * from burnrate.plaid_items where plaid_item_id = $1", [body.item_id]);
  for (const it of items) {
    if (body.webhook_type === "TRANSACTIONS" && ["SYNC_UPDATES_AVAILABLE", "DEFAULT_UPDATE", "RECURRING_TRANSACTIONS_UPDATE"].includes(body.webhook_code)) await syncItem(it);
    if (body.webhook_type === "ITEM" && ["ERROR", "PENDING_EXPIRATION", "PENDING_DISCONNECT"].includes(body.webhook_code)) await db.q("update burnrate.plaid_items set status = 'login_required' where id = $1", [it.id]);
    if (body.webhook_type === "ITEM" && body.webhook_code === "LOGIN_REPAIRED") await db.q("update burnrate.plaid_items set status = 'ok' where id = $1", [it.id]);
  }
  return 200;
}
