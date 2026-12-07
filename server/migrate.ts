// `npm run migrate`: applies pending migrations to DATABASE_URL (or local PGlite) in order, then exits.
// `npm run migrate -- --check` only lists what's pending.
process.env.BURNRATE_MIGRATE_SCRIPT = "1";
await import("./env");
const { db, migrate, pendingMigrations } = await import("./db");
const target = process.env.DATABASE_URL ? `DATABASE_URL host ${new URL(process.env.DATABASE_URL).hostname}` : "local PGlite";
const pending = await pendingMigrations(db);
console.log(`Target: ${target}`);
console.log(pending.length ? `Pending: ${pending.join(", ")}` : "Nothing pending.");
if (!process.argv.includes("--check") && pending.length) {
  await migrate(db, (m) => console.log("  " + m));
  console.log("Done.");
}
await db.close();
export {};
