import "./env";
import { createApp } from "./app";
import { supabaseAuth } from "./auth";
import { plaidEnabled, retryRevocations } from "./plaid";
import { coachConfigured } from "./coach";
import { aiName, aiModel } from "./ai";
import { checkThresholds, logError } from "./monitor";
import { pruneAiUsage } from "./aibudget";

const app = createApp();
const port = Number(process.env.PORT ?? 8787);
app.listen(port, () => console.log(`BurnRate API on http://localhost:${port}  (database: ${process.env.DATABASE_URL ? "Supabase/Postgres" : "local PGlite"}, auth: ${supabaseAuth ? "Supabase" : "local"}, plaid: ${plaidEnabled() ? "on" : "off"}, ai: ${coachConfigured() ? `${aiName()} (${aiModel()})` : "off"}, csp: ${process.env.CSP_MODE === "enforce" ? "enforced" : "report-only"})`));

// Background work (safe on several instances: each job claims its rows).
const every = (ms: number, name: string, fn: () => Promise<unknown>) => {
  const run = () => fn().catch((e) => logError(name, e));
  setTimeout(run, 5000);
  setInterval(run, ms).unref();
};
every(10 * 60000, "revocation retry", () => retryRevocations());
every(5 * 60000, "alert thresholds", () => checkThresholds());
every(24 * 3600000, "prune ai usage", () => pruneAiUsage());
