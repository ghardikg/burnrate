// Redacted monitoring. Events carry a type, a pseudonymous user hash and small, non-financial
// details (codes, counts). Never names, emails, amounts, merchants, tokens or raw IPs.
// Each event is stored in burnrate.security_events and printed as one JSON line, so any log
// drain (Render, Railway, Fly, Datadog…) can alert on it. ALERT_WEBHOOK_URL (optional) receives
// a short count summary when a threshold is crossed.

import { db, pseudonym } from "./db";

export type EventType =
  | "auth_failed" | "authz_denied" | "rate_limited" | "csrf_blocked"
  | "webhook_invalid" | "webhook_unknown_item" | "webhook_duplicate"
  | "sync_failed" | "revocation_failed" | "revocation_retried" | "deletion_failed" | "deletion_done"
  | "ai_budget_reached" | "ai_unusual" | "server_error";

const SAFE_KEY = /^(code|status|route|step|count|kind|limit|item|reason|attempts|directive|blocked)$/;
function clean(detail: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(detail)) {
    if (!SAFE_KEY.test(k)) continue;
    out[k] = typeof v === "string" ? redact(v).slice(0, 120) : typeof v === "number" || typeof v === "boolean" ? v : undefined;
  }
  return out;
}

/** Strips things that look like money, long numbers, emails and tokens from free text. */
export function redact(s: string): string {
  return s
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/\b(access|public|link)-(sandbox|development|production)-[\w-]+/gi, "[plaid-token]")
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g, "[jwt]")
    .replace(/\b(gsk|sk|xai|sb_secret)_[\w-]{8,}/gi, "[key]")
    .replace(/\$\s?\d[\d,]*(\.\d+)?/g, "[amount]")
    .replace(/\b\d{4,}\b/g, "[number]");
}

export async function securityEvent(type: EventType, opts: { userId?: string; detail?: Record<string, unknown> } = {}) {
  const user_hash = opts.userId ? pseudonym(opts.userId) : null;
  const detail = clean(opts.detail ?? {});
  console.warn(JSON.stringify({ evt: type, user: user_hash, ...detail, at: new Date().toISOString() }));
  try { await db.q("insert into burnrate.security_events (at, type, user_hash, detail) values ($1, $2, $3, $4::jsonb)", [Date.now(), type, user_hash, JSON.stringify(detail)]); }
  catch { /* monitoring must never break the request */ }
}

/** Logs an unexpected error without its payload (no query parameters, bodies or tokens). */
export function logError(where: string, e: unknown) {
  const err = e as { name?: string; message?: string; code?: string };
  console.error(JSON.stringify({ evt: "error", where, name: err?.name, code: err?.code, message: redact(String(err?.message ?? e)).slice(0, 300), at: new Date().toISOString() }));
}

// ---------- thresholds ----------
const THRESHOLDS: Partial<Record<EventType, number>> = {
  sync_failed: 20, revocation_failed: 1, deletion_failed: 1, ai_budget_reached: 1, ai_unusual: 1,
  authz_denied: 200, auth_failed: 50, webhook_invalid: 10, csrf_blocked: 20, server_error: 20,
};
let lastAlert = 0;
export async function checkThresholds(now = Date.now()) {
  const since = now - 15 * 60000;
  const rows = await db.q<{ type: string; n: number }>("select type, count(*)::int as n from burnrate.security_events where at > $1 group by type", [since]);
  const over = rows.filter((r) => THRESHOLDS[r.type as EventType] !== undefined && r.n >= THRESHOLDS[r.type as EventType]!);
  await db.q("delete from burnrate.security_events where at < $1", [now - 90 * 86400000]); // 90-day retention
  if (!over.length || !process.env.ALERT_WEBHOOK_URL || now - lastAlert < 15 * 60000) return over;
  lastAlert = now;
  const text = `BurnRate alert (last 15 min): ${over.map((r) => `${r.type}=${r.n}`).join(", ")}. Run \`npm run security-report\` for details.`;
  await fetch(process.env.ALERT_WEBHOOK_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, content: text }) }).catch(() => {});
  return over;
}
