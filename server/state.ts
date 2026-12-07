import { db, one } from "./db";
import { emptyState, type AppState } from "../shared/types";
import { reduce, type Action } from "../shared/reducer";

const parse = (s: unknown): AppState => ({ ...emptyState(), ...((typeof s === "string" ? JSON.parse(s) : s) as AppState) });

export async function loadState(userId: string): Promise<{ version: number; state: AppState }> {
  const row = await one<{ version: number; state: unknown }>("select version, state from burnrate.user_state where user_id = $1", [userId]);
  if (!row) return { version: 0, state: emptyState() };
  return { version: row.version, state: parse(row.state) };
}

/** Apply actions atomically; returns the new version. */
export async function applyActions(userId: string, actions: Action[]): Promise<number> {
  return db.tx(async (q) => {
    const [row] = await q<{ version: number; state: unknown }>("select version, state from burnrate.user_state where user_id = $1 for update", [userId]);
    let next = row ? parse(row.state) : emptyState();
    for (const a of actions) next = reduce(next, a);
    const v = (row?.version ?? 0) + 1;
    await q("insert into burnrate.user_state (user_id, version, state) values ($1, $2, $3::jsonb) on conflict (user_id) do update set version = excluded.version, state = excluded.state", [userId, v, JSON.stringify(next)]);
    return v;
  });
}

export async function stateVersion(userId: string): Promise<number> {
  return (await one<{ version: number }>("select version from burnrate.user_state where user_id = $1", [userId]))?.version ?? 0;
}
