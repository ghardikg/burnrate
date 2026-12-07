// Each person's data is one JSON document in burnrate.user_state, keyed by their user id.
// The user id always comes from the verified session (or, for bank sync, from the bank
// connection's own row): never from the request body.

import { db, one } from "./db";
import type { AppState } from "../shared/types";
import { reduce, normalizeState, type Action } from "../shared/reducer";

/** Largest stored document (about 10 years of heavy use). Stops one account filling the database. */
export const MAX_STATE_BYTES = 20 * 1024 * 1024;

const parse = (s: unknown): AppState => normalizeState(typeof s === "string" ? JSON.parse(s) : s);

export async function loadState(userId: string): Promise<{ version: number; state: AppState }> {
  const row = await one<{ version: number; state: unknown }>("select version, state from burnrate.user_state where user_id = $1", [userId]);
  if (!row) return { version: 0, state: normalizeState({}) };
  return { version: row.version, state: parse(row.state) };
}

export class GuardFailed extends Error {}

/**
 * Applies actions atomically and returns the new version. `guard` runs first inside the same
 * transaction (e.g. "this bank connection still exists"); if it returns false nothing is written.
 */
export async function applyActions(userId: string, actions: Action[], guard?: (q: typeof db.q) => Promise<boolean>): Promise<number> {
  return db.tx(async (q) => {
    if (guard && !(await guard(q))) throw new GuardFailed("guard");
    const [row] = await q<{ version: number; state: unknown }>("select version, state from burnrate.user_state where user_id = $1 for update", [userId]);
    if (!row) {
      // Only users that exist get a document (the foreign key enforces it too).
      const [u] = await q<{ id: string }>("select id from burnrate.users where id = $1", [userId]);
      if (!u) throw new GuardFailed("no user");
    }
    let next = row ? parse(row.state) : normalizeState({});
    for (const a of actions) next = reduce(next, a);
    const json = JSON.stringify(next);
    if (json.length > MAX_STATE_BYTES) throw new Error("Your data has reached the storage limit.");
    const v = (row?.version ?? 0) + 1;
    await q("insert into burnrate.user_state (user_id, version, state) values ($1, $2, $3::jsonb) on conflict (user_id) do update set version = excluded.version, state = excluded.state", [userId, v, json]);
    return v;
  });
}

export async function stateVersion(userId: string): Promise<number> {
  return (await one<{ version: number }>("select version from burnrate.user_state where user_id = $1", [userId]))?.version ?? 0;
}
