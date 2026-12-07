// `npm run security-report`: last 24 hours of redacted monitoring events, plus queues that need attention.
process.env.BURNRATE_MIGRATE_SCRIPT = "1";
await import("../env");
const { db } = await import("../db");
const since = Date.now() - 24 * 3600000;
const byType = await db.q<{ type: string; n: number }>("select type, count(*)::int as n from burnrate.security_events where at > $1 group by type order by n desc", [since]);
const revocations = await db.q<{ reason: string; attempts: number; last_error: string; created_at: number }>("select reason, attempts, last_error, created_at from burnrate.plaid_revocations order by created_at");
const unfinished = await db.q<{ user_hash: string; steps: unknown; started_at: number }>("select user_hash, steps, started_at from burnrate.deletion_jobs where finished_at is null");
console.log("Events, last 24h:");
for (const r of byType) console.log(`  ${r.type.padEnd(22)} ${r.n}`);
if (!byType.length) console.log("  none");
console.log(`\nPlaid revocations waiting to be retried: ${revocations.length}`);
for (const r of revocations) console.log(`  ${r.reason}, ${r.attempts} attempt(s), last error ${r.last_error}, since ${new Date(r.created_at).toISOString()}`);
console.log(`\nAccount deletions not finished: ${unfinished.length}`);
for (const d of unfinished) console.log(`  ${d.user_hash} started ${new Date(d.started_at).toISOString()} steps ${JSON.stringify(d.steps)}`);
await db.close();
export {};
