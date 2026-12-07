// Account deletion. Requires the password again (recent authentication), then, in order:
//   1. stops every bank sync and revokes each Plaid Item (/item/remove); failures go to the
//      revocation retry queue, which keeps only the encrypted token, until Plaid confirms
//   2. deletes the Supabase Auth user (if that fails, nothing else is deleted and the person can retry)
//   3. deletes every BurnRate row for the user in one transaction: profile, sessions, email tokens,
//      passkeys, bank connections, the data document (accounts, transactions, splits, budgets,
//      rules, chats, imports, settings) and AI usage records
// Derived insights aren't stored separately: they're computed from the data document, so they go
// with it. Late Plaid webhooks find no connection and are ignored; a sync already running can't
// write because its connection and user rows are gone.
// A pseudonymous record (hashed id + which steps finished) stays in burnrate.deletion_jobs so a
// partial failure can be retried and audited. It holds no personal or financial data.

import { db, pseudonym } from "./db";
import { removeAllItems } from "./plaid";
import { deleteAuthUser } from "./auth";
import { securityEvent } from "./monitor";

export interface DeletionResult {
  deleted: boolean;
  bankRevocations: { revoked: number; queued: number };
  failedStep?: "auth_provider" | "database";
}

export async function deleteAccount(userId: string): Promise<DeletionResult> {
  const hash = pseudonym(userId);
  const steps: Record<string, string> = {};
  const save = () => db.q(
    "insert into burnrate.deletion_jobs (user_hash, started_at, steps) values ($1, $2, $3::jsonb) on conflict (user_hash) do update set steps = excluded.steps",
    [hash, Date.now(), JSON.stringify(steps)],
  );
  await save();

  const banks = await removeAllItems(userId);
  steps.banks = banks.queued ? `revoked ${banks.revoked}, queued ${banks.queued}` : `revoked ${banks.revoked}`;
  await save();

  try {
    await deleteAuthUser(userId);
    steps.auth_provider = "deleted";
    await save();
  } catch (e) {
    steps.auth_provider = "failed";
    await save();
    void securityEvent("deletion_failed", { userId, detail: { step: "auth_provider" } });
    return { deleted: false, bankRevocations: banks, failedStep: "auth_provider" };
  }

  try {
    await db.tx(async (q) => {
      await q("delete from burnrate.ai_usage where user_id = $1", [userId]);
      // Cascades to sessions, tokens, user_state, plaid_items and passkeys.
      await q("delete from burnrate.users where id = $1", [userId]);
    });
    steps.database = "deleted";
  } catch {
    steps.database = "failed";
    await save();
    void securityEvent("deletion_failed", { userId, detail: { step: "database" } });
    return { deleted: false, bankRevocations: banks, failedStep: "database" };
  }
  await db.q("update burnrate.deletion_jobs set steps = $1::jsonb, finished_at = $2 where user_hash = $3", [JSON.stringify(steps), Date.now(), hash]);
  void securityEvent("deletion_done", { detail: { count: banks.queued } });
  return { deleted: true, bankRevocations: banks };
}
