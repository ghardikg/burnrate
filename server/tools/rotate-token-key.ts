// `npm run rotate-token-key`: after setting a new APP_SECRET and moving the old one to
// APP_SECRET_PREVIOUS, re-encrypts every stored Plaid access token with the new key.
// Then remove APP_SECRET_PREVIOUS and restart. Prints counts only.
process.env.BURNRATE_MIGRATE_SCRIPT = "1";
await import("../env");
if (!process.env.APP_SECRET_PREVIOUS) { console.error("Set APP_SECRET_PREVIOUS to the old secret first."); process.exit(1); }
const { db, encrypt, decrypt } = await import("../db");
let n = 0, failed = 0;
for (const table of ["plaid_items", "plaid_revocations"]) {
  const rows = await db.q<{ id: string; access_token: string }>(`select id, access_token from burnrate.${table}`);
  for (const r of rows) {
    try { await db.q(`update burnrate.${table} set access_token = $1 where id = $2`, [encrypt(decrypt(r.access_token)), r.id]); n++; }
    catch { failed++; }
  }
}
console.log(`Re-encrypted ${n} token(s)${failed ? `, ${failed} could not be decrypted with either key` : ""}.`);
await db.close();
process.exit(failed ? 1 : 0);
export {};
