import "./env";
import express from "express";
import path from "node:path";
import fs from "node:fs";
import { db } from "./db";
import { authRouter, loadSession, requireUser, deleteAuthUser, supabaseAuth, setSessionCookie } from "./auth";
import { plaidRouter, plaidEnabled, handleWebhook, removeAllItems } from "./plaid";
import { coachRouter, coachConfigured, receiptRouter } from "./coach";
import { aiName, aiModel } from "./ai";
import { statementRouter } from "./statement";
import { applyActions, loadState, stateVersion } from "./state";
import { SERVER_ONLY, type Action } from "../shared/reducer";

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});

// Plaid webhook needs the raw body for signature checks.
app.post("/api/plaid/webhook", express.text({ type: "*/*", limit: "1mb" }), async (req, res) => {
  res.sendStatus(await handleWebhook(String(req.body ?? ""), req.get("plaid-verification")));
});

app.use(express.json({ limit: "15mb" }));
app.use(loadSession);
// CSRF: state-changing API calls must come from our own pages (custom header + JSON).
app.use("/api", (req, res, next) => {
  if (req.method === "GET" || req.path.startsWith("/auth/confirm")) return next();
  if (req.get("x-burnrate") !== "1") return res.status(403).json({ error: "Bad request." });
  next();
});

app.get("/api/config", (_req, res) => res.json({ plaid: plaidEnabled, coach: coachConfigured(), ai: coachConfigured(), aiName: aiName(), supabase: supabaseAuth }));
app.use("/api/auth", authRouter);
app.use("/api/plaid", plaidRouter);
app.use("/api/coach", coachRouter);
app.use("/api/receipt", receiptRouter);
app.use("/api/statement", statementRouter);

app.get("/api/state", requireUser, async (req, res) => res.json(await loadState(req.user!.id)));
app.get("/api/state/version", requireUser, async (req, res) => res.json({ version: await stateVersion(req.user!.id) }));
app.post("/api/actions", requireUser, async (req, res) => {
  const actions = (Array.isArray(req.body.actions) ? req.body.actions : []) as Action[];
  if (!actions.length) return res.status(400).json({ error: "Nothing to save." });
  if (actions.some((a) => !a || typeof a.type !== "string" || SERVER_ONLY.includes(a.type))) return res.status(400).json({ error: "Not allowed." });
  try {
    res.json({ version: await applyActions(req.user!.id, actions) });
  } catch (e) {
    res.status(400).json({ error: "Couldn't save that change: " + (e as Error).message });
  }
});

// Key used to encrypt backups made without a password (only this account can open them).
app.get("/api/backup-key", requireUser, (req, res) => res.json({ key: req.user!.backup_key }));

app.post("/api/account/delete", requireUser, async (req, res) => {
  if (req.body.confirm !== "DELETE") return res.status(400).json({ error: "Type DELETE to confirm." });
  await removeAllItems(req.user!.id);
  await deleteAuthUser(req.user!.id); // Supabase Auth
  await db.q("delete from burnrate.users where id = $1", [req.user!.id]); // cascades to sessions, state, passkeys, tokens
  await db.q("delete from burnrate.ai_usage where user_id = $1", [req.user!.id]);
  setSessionCookie(res, null);
  res.json({ ok: true });
});

app.use("/api", (_req, res) => res.status(404).json({ error: "Not found" }));
app.use("/api", (err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ error: "Something went wrong on our side. Try again." });
});

// Production: serve the built site.
const dist = path.resolve("dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  app.get(/.*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

const port = Number(process.env.PORT ?? 8787);
app.listen(port, () => console.log(`BurnRate API on http://localhost:${port}  (database: ${process.env.DATABASE_URL ? "Supabase/Postgres" : "local PGlite"}, auth: ${supabaseAuth ? "Supabase" : "local"}, plaid: ${plaidEnabled ? "on" : "off"}, ai: ${coachConfigured() ? `${aiName()} (${aiModel()})` : "off"})`));
