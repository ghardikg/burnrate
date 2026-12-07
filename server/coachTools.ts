// Read-only tools the AI coach can call. Every number is computed here, in code, from the
// signed-in person's own data; the model only sees the few fields a question needs.
//
// Rules for every tool:
// - The user is fixed when the context is built from the verified session. Nothing the model
//   sends can name another user, and no tool writes anything.
// - No account numbers, masks, ids, notes, raw bank descriptions or tokens are ever returned.
//   Account and merchant names are trimmed and have digit runs removed.
// - Text that came from banks or the person (merchant names) is untrusted: it's returned as data
//   in a JSON field the system prompt tells the model never to follow.

import type { AppState, CategoryId, ISODate } from "../shared/types";
import type { Model } from "../shared/model";
import type { ToolDef } from "./ai";
import { CATEGORIES, CAT, SPENDING_CATEGORIES } from "../shared/categories";
import { totals, isDebt } from "../shared/engine";
import { estimateBasis, type Connection } from "../shared/basis";
import { fmtMoney, addDays, monthKey } from "../shared/util";

export interface ToolContext { state: AppState; model: Model; now: Date; connections: Connection[] }

const CAT_IDS = CATEGORIES.map((c) => c.id) as CategoryId[];
const SPEND_IDS = SPENDING_CATEGORIES.map((c) => c.id) as CategoryId[];
const MAX_RANGE_DAYS = 400;
const money = (c: number) => fmtMoney(c);

/** Untrusted text from banks/people: no control characters, no long digit runs, short. */
export function safeText(s: string | undefined, max = 40): string {
  return String(s ?? "").replace(/[\u0000-\u001f\u007f<>`]/g, " ").replace(/\d{4,}/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

const isDate = (s: unknown): s is ISODate => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
function range(args: Record<string, unknown>, today: ISODate): { from: ISODate; to: ISODate } | { error: string } {
  const from = args.start_date, to = args.end_date;
  if (!isDate(from) || !isDate(to)) return { error: "start_date and end_date must be YYYY-MM-DD." };
  if (from > to) return { error: "start_date is after end_date." };
  if ((Date.parse(to) - Date.parse(from)) / 86400000 > MAX_RANGE_DAYS) return { error: `Ranges are limited to ${MAX_RANGE_DAYS} days.` };
  return { from, to: to > today ? today : to };
}
const category = (v: unknown, ids = CAT_IDS): CategoryId | undefined | { error: string } =>
  v === undefined || v === null || v === "" ? undefined : ids.includes(v as CategoryId) ? (v as CategoryId) : { error: `Unknown category. Use one of: ${ids.join(", ")}.` };

const dateProps = { start_date: { type: "string", description: "YYYY-MM-DD, inclusive" }, end_date: { type: "string", description: "YYYY-MM-DD, inclusive" } };

export const TOOLS: ToolDef[] = [
  { name: "spending_total", description: "Total spending for a date range, optionally for one category. Use for questions like 'how much did I spend on food last month'.",
    parameters: { type: "object", properties: { ...dateProps, category: { type: "string", enum: SPEND_IDS } }, required: ["start_date", "end_date"], additionalProperties: false } },
  { name: "spending_by_category", description: "Spending per category for a date range, largest first.",
    parameters: { type: "object", properties: dateProps, required: ["start_date", "end_date"], additionalProperties: false } },
  { name: "income_total", description: "Total income (paychecks, deposits) for a date range.",
    parameters: { type: "object", properties: dateProps, required: ["start_date", "end_date"], additionalProperties: false } },
  { name: "list_transactions", description: "Individual transactions (date, merchant, category, amount) for a date range. Only use when the question needs specific purchases. At most 20 rows.",
    parameters: { type: "object", properties: { ...dateProps, category: { type: "string", enum: CAT_IDS }, merchant_contains: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 20 } }, required: ["start_date", "end_date"], additionalProperties: false } },
  { name: "safe_to_spend", description: "How much is safe to spend now, with its time horizon, the bills included, the last bank sync and any missing or stale inputs.",
    parameters: { type: "object", properties: {}, additionalProperties: false } },
  { name: "subscriptions", description: "Detected subscriptions with monthly cost.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  { name: "budgets", description: "Monthly budgets and how much of each is spent this month.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  { name: "card_balances", description: "Credit card and loan balances with APR, minimum payment and due date.", parameters: { type: "object", properties: {}, additionalProperties: false } },
  { name: "friends_owe", description: "How much friends owe the person from split purchases.", parameters: { type: "object", properties: {}, additionalProperties: false } },
];

export function runTool(name: string, rawArgs: string, ctx: ToolContext): unknown {
  let args: Record<string, unknown> = {};
  try { args = rawArgs ? JSON.parse(rawArgs) : {}; } catch { return { error: "Arguments must be JSON." }; }
  if (typeof args !== "object" || args === null || Array.isArray(args)) return { error: "Arguments must be an object." };
  const { model: m, state } = ctx;
  const today = m.today;
  switch (name) {
    case "spending_total": {
      const r = range(args, today); if ("error" in r) return r;
      const c = category(args.category, SPEND_IDS); if (c && typeof c === "object") return c;
      const t = totals(m.entries, r.from, r.to);
      return { start_date: r.from, end_date: r.to, category: c ? CAT[c].name : "all spending", total: money(c ? t.byCategory[c] ?? 0 : t.spend), counted_transactions: c ? m.entries.filter((e) => e.txn.date >= r.from && e.txn.date <= r.to && e.alloc.some((x) => x.category === c)).length : t.count };
    }
    case "spending_by_category": {
      const r = range(args, today); if ("error" in r) return r;
      const t = totals(m.entries, r.from, r.to);
      return { start_date: r.from, end_date: r.to, total: money(t.spend), by_category: Object.entries(t.byCategory).filter(([, v]) => (v ?? 0) > 0).sort((a, b) => b[1]! - a[1]!).map(([k, v]) => ({ category: CAT[k as CategoryId].name, total: money(v!) })) };
    }
    case "income_total": {
      const r = range(args, today); if ("error" in r) return r;
      return { start_date: r.from, end_date: r.to, income: money(totals(m.entries, r.from, r.to).income) };
    }
    case "list_transactions": {
      const r = range(args, today); if ("error" in r) return r;
      const c = category(args.category); if (c && typeof c === "object") return c;
      const q = typeof args.merchant_contains === "string" ? args.merchant_contains.toLowerCase().slice(0, 40) : "";
      const lim = Math.max(1, Math.min(20, Number(args.limit) || 10));
      const rows = m.entries
        .filter((e) => e.txn.date >= r.from && e.txn.date <= r.to && !e.txn.removed && e.kind !== "transfer")
        .filter((e) => !c || e.category === c || e.alloc.some((x) => x.category === c))
        .filter((e) => !q || e.merchant.toLowerCase().includes(q))
        .sort((a, b) => (a.txn.date < b.txn.date ? 1 : -1));
      return { start_date: r.from, end_date: r.to, matching: rows.length, shown: Math.min(lim, rows.length),
        transactions: rows.slice(0, lim).map((e) => ({ date: e.txn.date, merchant: safeText(e.merchant), category: CAT[e.category].name, amount: money(e.txn.amount), pending: e.txn.pending || undefined })) };
    }
    case "safe_to_spend": {
      const b = estimateBasis(state, m, ctx.now, ctx.connections);
      if (!b.hasBalance) return { estimate: null, reason: "No spending account is counted, so there is no balance to start from. Do not guess a number.", issues: b.issues };
      return {
        safe_to_spend: money(Math.max(0, m.safe.amount)), short_of_buffer: m.safe.amount < 0 ? money(-m.safe.amount) : undefined,
        horizon_end: b.horizonEnd, horizon: b.horizonReason === "payday" ? "until the next paycheck" : "next 30 days (no paycheck found)",
        starting_cash: money(m.safe.cash), buffer_kept_aside: money(b.buffer),
        bills_included: b.bills.slice(0, 12).map((x) => ({ name: safeText(x.name), date: x.date, amount: money(x.amount) })), bills_total: money(b.billsTotal),
        last_successful_bank_sync: b.lastSync ?? "no bank-synced accounts", stale_or_missing_inputs: b.issues,
      };
    }
    case "subscriptions":
      return { monthly_total: money(m.subs.monthly), yearly_total: money(m.subs.yearly), subscriptions: m.subs.list.slice(0, 25).map((x) => ({ name: safeText(x.name), monthly: money(x.monthly), next_date: x.nextDate })) };
    case "budgets": {
      const spent = m.month.totals.byCategory;
      return { month: monthKey(today), budgets: Object.entries(state.budgets).map(([k, v]) => ({ category: CAT[k as CategoryId]?.name ?? "Other", budget: money(v!), spent: money(spent[k as CategoryId] ?? 0) })) };
    }
    case "card_balances":
      return { cards: state.accounts.filter((a) => !a.closed && isDebt(a)).map((a, i) => {
        const st = a.statement ?? {};
        return { name: safeText(a.name, 30) || `${a.type === "loan" ? "Loan" : "Card"} ${i + 1}`, type: a.type, balance: money(m.balances.byId[a.id] ?? 0),
          apr: st.apr?.value, minimum_payment: st.minimumPayment ? money(st.minimumPayment.value) : undefined, due_date: st.dueDate?.value };
      }) };
    case "friends_owe":
      return { total: money(m.friends.total), people: m.friends.people.filter((p) => p.owed > 0).map((p) => ({ first_name: safeText(p.name.split(" ")[0], 20), owes: money(p.owed) })) };
    default:
      return { error: "Unknown tool." };
  }
}

/** The only context sent before any tool call: dates and category names, no figures. */
export function baseContext(today: ISODate): string {
  return `Today is ${today}. Last month was ${monthKey(addDays(today.slice(0, 8) + "01", -1))}. Spending categories: ${SPENDING_CATEGORIES.map((c) => `${c.id} (${c.name})`).join(", ")}.`;
}
