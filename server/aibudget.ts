// Every AI call goes through useAi(): per-user request limits, a per-user daily token allowance,
// and a hard monthly token ceiling for the whole app. Usage is reserved before the call (so
// concurrent requests on any instance can't overshoot the ceiling) and settled after.
//
//   AI_USER_REQUESTS_PER_MINUTE (6)   AI_USER_REQUESTS_PER_DAY (60)
//   AI_USER_TOKENS_PER_DAY (150000)   AI_MONTHLY_TOKEN_BUDGET (3000000; 0 turns AI off)
//   AI_UNUSUAL_TOKENS_PER_HOUR (60000) → raises an "ai_unusual" monitoring event

import { db } from "./db";
import { hit } from "./limits";
import { securityEvent } from "./monitor";
import { aiChat, estimateTokens, type AiMessage, type AiResult, type ToolDef } from "./ai";

const num = (v: string | undefined, d: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
export const budgetConfig = () => ({
  perMinute: num(process.env.AI_USER_REQUESTS_PER_MINUTE, 6),
  perDay: num(process.env.AI_USER_REQUESTS_PER_DAY, 60),
  userTokensPerDay: num(process.env.AI_USER_TOKENS_PER_DAY, 150000),
  monthlyTokens: num(process.env.AI_MONTHLY_TOKEN_BUDGET, 3000000),
  unusualPerHour: num(process.env.AI_UNUSUAL_TOKENS_PER_HOUR, 60000),
});

export class BudgetError extends Error {
  constructor(message: string, public scope: "user" | "global" | "rate", public status = 429) { super(message); }
}

const monthStart = (now = new Date()) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
const nextMonthLabel = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

/** Counts one user-initiated AI request (a chat message, a receipt, a statement). */
export async function countAiRequest(userId: string) {
  const c = budgetConfig();
  if (await hit("ai-minute", userId, c.perMinute, 60)) throw new BudgetError("You're going quickly. Give it a minute and try again.", "rate");
  if (await hit("ai-day", userId, c.perDay, 86400)) throw new BudgetError(`You've reached today's limit of ${c.perDay} AI requests. It resets within 24 hours.`, "rate");
}

async function reserve(userId: string, kind: string, estimate: number): Promise<number> {
  const c = budgetConfig();
  return db.tx(async (q) => {
    await q("select pg_advisory_xact_lock(724391)"); // one reservation at a time, across instances
    const now = Date.now();
    const [{ month }] = await q<{ month: string }>("select coalesce(sum(tokens), 0)::bigint as month from burnrate.ai_usage where ts >= $1", [monthStart()]);
    if (c.monthlyTokens <= 0 || Number(month) + estimate > c.monthlyTokens) {
      void securityEvent("ai_budget_reached", { detail: { kind: "global", limit: c.monthlyTokens } });
      throw new BudgetError(`BurnRate's AI budget for this month is used up, so the coach, receipt reading and AI statement labelling are paused until ${nextMonthLabel()}. Everything else keeps working.`, "global");
    }
    const [{ day }] = await q<{ day: string }>("select coalesce(sum(tokens), 0)::bigint as day from burnrate.ai_usage where user_id = $1 and ts > $2", [userId, now - 86400000]);
    if (Number(day) + estimate > c.userTokensPerDay) {
      void securityEvent("ai_budget_reached", { userId, detail: { kind: "user", limit: c.userTokensPerDay } });
      throw new BudgetError("You've used today's AI allowance. It resets within 24 hours.", "user");
    }
    const [row] = await q<{ id: string }>("insert into burnrate.ai_usage (user_id, ts, tokens, kind) values ($1, $2, $3, $4) returning id", [userId, now, estimate, kind]);
    return Number(row.id);
  });
}

async function settle(userId: string, id: number, tokens: number) {
  await db.q("update burnrate.ai_usage set tokens = $1 where id = $2", [tokens, id]);
  const c = budgetConfig();
  const [{ hour }] = await db.q<{ hour: string }>("select coalesce(sum(tokens), 0)::bigint as hour from burnrate.ai_usage where user_id = $1 and ts > $2", [userId, Date.now() - 3600000]);
  // Alert once per hour per person when their usage looks unusual.
  if (Number(hour) > c.unusualPerHour && !(await hit("ai-unusual-alerted", userId, 1, 3600))) {
    void securityEvent("ai_unusual", { userId, detail: { count: Number(hour) } });
  }
}

/** One model call, inside the budget. */
export async function useAi(userId: string, kind: string, opts: { messages: AiMessage[]; schema?: { name: string; schema: object }; tools?: ToolDef[]; maxTokens?: number; timeoutMs?: number }): Promise<AiResult> {
  const estimate = estimateTokens(opts.messages, opts.maxTokens ?? 2000);
  const id = await reserve(userId, kind, estimate);
  try {
    const r = await aiChat(opts);
    await settle(userId, id, r.tokens);
    return r;
  } catch (e) {
    await settle(userId, id, 0);
    throw e;
  }
}

/** Old usage rows are only needed for the monthly ceiling. */
export const pruneAiUsage = () => db.q("delete from burnrate.ai_usage where ts < $1", [Date.now() - 40 * 86400000]);
