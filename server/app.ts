// The Express app, without listening: index.ts starts it, tests drive it directly.
import express, { type Request, type Response, type NextFunction } from "express";
import path from "node:path";
import fs from "node:fs";
import { authRouter, loadSession, requireUser, supabaseAuth, setSessionCookie, verifyPassword, ALLOWED_ORIGINS } from "./auth";
import { plaidRouter, plaidEnabled, handleWebhook, PLAID_ENV } from "./plaid";
import { coachRouter, coachConfigured, receiptRouter } from "./coach";
import { aiName } from "./ai";
import { statementRouter } from "./statement";
import { applyActions, loadState, stateVersion, GuardFailed } from "./state";
import { deleteAccount } from "./deletion";
import { limit } from "./limits";
import { securityEvent, logError, redact } from "./monitor";
import { CLIENT_ACTIONS, type Action } from "../shared/reducer";

const IS_PROD = process.env.NODE_ENV === "production";
const HTTPS = new URL(process.env.APP_URL ?? "http://localhost:5173").protocol === "https:";

/**
 * Content Security Policy. Plaid Link needs its script and iframe from cdn.plaid.com and talks to
 * the Plaid API host. Shipped as Report-Only until CSP_MODE=enforce, so it can be checked against
 * Plaid Link and sign-in on a real deployment first (violations arrive at /api/csp-report).
 */
const plaidApiHost = `https://${PLAID_ENV === "production" ? "production" : PLAID_ENV === "development" ? "development" : "sandbox"}.plaid.com`;
export const CSP = [
  "default-src 'self'",
  "script-src 'self' https://cdn.plaid.com",
  "frame-src https://cdn.plaid.com",
  `connect-src 'self' ${plaidApiHost}`,
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(HTTPS ? ["upgrade-insecure-requests"] : []),
  "report-uri /api/csp-report",
].join("; ");

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  // Only trust X-Forwarded-For when actually behind a proxy (TRUST_PROXY=1 on Render/Railway/Fly);
  // otherwise anyone could fake their IP and dodge rate limits.
  app.set("trust proxy", process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY : false);

  app.use((req, res, next) => {
    if (IS_PROD && HTTPS && !req.secure && req.method === "GET") return res.redirect(301, new URL(req.originalUrl, process.env.APP_URL).toString());
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), publickey-credentials-get=(self), publickey-credentials-create=(self)");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader(process.env.CSP_MODE === "enforce" ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only", CSP);
    if (IS_PROD && HTTPS) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    next();
  });

  // Private responses must never be cached by a browser, proxy or CDN and served to someone else.
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Vary", "Cookie");
    next();
  });

  // Plaid webhook: raw body for signature checks; acknowledged fast, processed after.
  app.post("/api/plaid/webhook", limit("plaid-webhook", 300, 60, "ip"), express.text({ type: "*/*", limit: "1mb" }), async (req, res, next) => {
    try {
      const r = await handleWebhook(String(req.body ?? ""), req.get("plaid-verification"));
      res.sendStatus(r.status);
      if (r.work) await r.work;
    } catch (e) { next(e); }
  });
  // CSP violation reports (redacted: only the directive and the blocked host).
  app.post("/api/csp-report", limit("csp-report", 60, 60, "ip"), express.json({ type: ["application/csp-report", "application/json", "application/reports+json"], limit: "20kb" }), (req, res) => {
    const r = (req.body?.["csp-report"] ?? req.body?.[0]?.body ?? {}) as Record<string, string>;
    let blocked = "";
    try { blocked = new URL(r["blocked-uri"] ?? r.blockedURL ?? "").host; } catch { blocked = String(r["blocked-uri"] ?? "").slice(0, 20); }
    console.warn(JSON.stringify({ evt: "csp_violation", directive: r["violated-directive"] ?? r.effectiveDirective, blocked }));
    res.sendStatus(204);
  });

  // Larger bodies only where files are uploaded or a backup is restored.
  app.use(["/api/statement", "/api/receipt"], express.json({ limit: "15mb" }));
  app.use("/api/actions", express.json({ limit: "25mb" }));
  app.use(express.json({ limit: "1mb" }));
  app.use(loadSession);

  // CSRF: the session cookie is SameSite=Lax; on top of that, state-changing API calls must carry
  // our custom header (which a cross-site form can't send) and, when the browser says where the
  // request came from, come from our own origin.
  app.use("/api", (req, res, next) => {
    if (req.method === "GET" || req.method === "HEAD" || req.path.startsWith("/auth/confirm")) return next();
    const origin = req.get("origin");
    const site = req.get("sec-fetch-site");
    const bad = req.get("x-burnrate") !== "1" || (origin && !ALLOWED_ORIGINS.has(origin)) || site === "cross-site";
    if (bad) {
      void securityEvent("csrf_blocked", { userId: req.user?.id, detail: { route: req.path } });
      return res.status(403).json({ error: "Bad request." });
    }
    next();
  });

  app.get("/api/config", (_req, res) => res.json({
    plaid: plaidEnabled(), plaidEnv: PLAID_ENV, coach: coachConfigured(), ai: coachConfigured(), aiName: aiName(), supabase: supabaseAuth,
    supportEmail: process.env.SUPPORT_EMAIL || null, operatorName: process.env.OPERATOR_NAME || null, termsUrl: process.env.TERMS_URL || null,
  }));
  app.use("/api/auth", authRouter);
  app.use("/api/plaid", plaidRouter);
  app.use("/api/coach", coachRouter);
  app.use("/api/receipt", receiptRouter);
  app.use("/api/statement", statementRouter);

  app.get("/api/state", requireUser, limit("state-read", 600, 600), async (req, res) => res.json(await loadState(req.user!.id)));
  app.get("/api/state/version", requireUser, async (req, res) => res.json({ version: await stateVersion(req.user!.id) }));
  app.post("/api/actions", requireUser, limit("actions", 600, 600), async (req, res) => {
    const actions = (Array.isArray(req.body.actions) ? req.body.actions : []) as Action[];
    if (!actions.length || actions.length > 500) return res.status(400).json({ error: "Nothing to save." });
    if (actions.some((a) => !a || typeof a !== "object" || typeof a.type !== "string" || !CLIENT_ACTIONS.has(a.type))) return res.status(400).json({ error: "Not allowed." });
    try {
      res.json({ version: await applyActions(req.user!.id, actions) });
    } catch (e) {
      if (e instanceof GuardFailed) return res.status(401).json({ error: "Please sign in." });
      res.status(400).json({ error: "Couldn't save that change: " + redact((e as Error).message).slice(0, 120) });
    }
  });

  // Key used to encrypt backups made without a password (only this account can open them).
  app.get("/api/backup-key", requireUser, (req, res) => res.json({ key: req.user!.backup_key }));

  app.post("/api/account/delete", requireUser, limit("account-delete", 5, 3600), async (req, res, next) => {
    try {
      if (req.body.confirm !== "DELETE") return res.status(400).json({ error: "Type DELETE to confirm." });
      if (typeof req.body.password !== "string" || !(await verifyPassword(req.user!, req.body.password))) {
        void securityEvent("auth_failed", { userId: req.user!.id, detail: { reason: "delete_reauth" } });
        return res.status(401).json({ error: "That password isn't right. Enter your current password to delete your account." });
      }
      const r = await deleteAccount(req.user!.id);
      if (!r.deleted) {
        return res.status(502).json({ ...r, error: r.failedStep === "auth_provider"
          ? "We couldn't remove your sign-in yet, so nothing else was deleted. Please try again in a few minutes."
          : "We couldn't finish deleting your data. Please try again; nothing you can sign in to was left half-deleted." });
      }
      setSessionCookie(res, null);
      res.json({ ok: true, ...r });
    } catch (e) { next(e); }
  });

  app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
  app.use("/api", (err: Error & { type?: string; status?: number }, req: Request, res: Response, _next: NextFunction) => {
    if (err.type === "entity.too.large") return res.status(413).json({ error: "That's too large." });
    if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Bad request." });
    logError(req.path, err);
    void securityEvent("server_error", { userId: req.user?.id, detail: { route: req.baseUrl + req.path } });
    res.status(500).json({ error: "Something went wrong on our side. Try again." });
  });

  // Production: serve the built site. index.html is never cached; hashed assets are.
  const dist = path.resolve("dist");
  if (fs.existsSync(dist)) {
    app.use("/assets", express.static(path.join(dist, "assets"), { maxAge: "365d", immutable: true }));
    app.use(express.static(dist, { index: false, maxAge: 0 }));
    app.get(/.*/, (_req, res) => { res.setHeader("Cache-Control", "no-cache"); res.sendFile(path.join(dist, "index.html")); });
  }
  return app;
}
