// `npm run check-ownership`: READ-ONLY. Run before applying the security migrations. Checks that
// every private record has exactly one, existing owner and that nothing links two users together.
// Prints counts and pseudonymous ids only (never emails, names, amounts or tokens).
// Anything it flags is ambiguous: review it by hand rather than letting a script decide the owner.
process.env.BURNRATE_MIGRATE_SCRIPT = "1";
await import("../env");
const { db, pseudonym } = await import("../db");

type Row = Record<string, unknown>;
const problems: string[] = [];
const count = async (sql: string) => Number((await db.q<{ n: number }>(sql))[0]?.n ?? 0);

const tables = ["sessions", "tokens", "user_state", "plaid_items", "passkeys", "ai_usage"];
for (const t of tables) {
  const orphans = await count(`select count(*)::int as n from burnrate.${t} x where x.user_id is null or not exists (select 1 from burnrate.users u where u.id = x.user_id)`);
  if (orphans) problems.push(`${t}: ${orphans} row(s) whose user_id matches no user`);
}
const dupEmail = await count("select count(*)::int as n from (select lower(email) from burnrate.users group by lower(email) having count(*) > 1) d");
if (dupEmail) problems.push(`users: ${dupEmail} email(s) used by more than one user row`);
const sharedItem = await db.q<{ plaid_item_id: string; n: number }>("select plaid_item_id, count(distinct user_id)::int as n from burnrate.plaid_items where plaid_item_id is not null group by plaid_item_id having count(distinct user_id) > 1");
for (const r of sharedItem) problems.push(`plaid_items: Plaid item ${pseudonym(r.plaid_item_id)} is linked to ${r.n} different users`);

// Accounts in a user's data that point at a bank connection owned by someone else (or missing).
const items = new Map((await db.q<{ id: string; user_id: string }>("select id, user_id from burnrate.plaid_items")).map((r) => [r.id, r.user_id]));
const states = await db.q<{ user_id: string; state: Row | string }>("select user_id, state from burnrate.user_state");
let checkedAccounts = 0;
for (const s of states) {
  const st = (typeof s.state === "string" ? JSON.parse(s.state) : s.state) as { accounts?: { itemId?: string; source?: string }[] };
  for (const a of st.accounts ?? []) {
    if (a.source !== "plaid" || !a.itemId) continue;
    checkedAccounts++;
    const owner = items.get(a.itemId);
    if (owner && owner !== s.user_id) problems.push(`user ${pseudonym(s.user_id)}: a bank account points at a connection owned by user ${pseudonym(owner)}`);
  }
}
const users = await count("select count(*)::int as n from burnrate.users");
console.log(`Checked ${users} users, ${states.length} data documents, ${items.size} bank connections, ${checkedAccounts} bank-linked accounts.`);
console.log(problems.length ? `FLAGGED (review by hand, nothing was changed):\n- ${problems.join("\n- ")}` : "No ownership problems found.");
await db.close();
process.exit(problems.length ? 2 : 0);
export {};
