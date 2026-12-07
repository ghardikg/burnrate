// One computed model per data change. Every page reads from this, so every page shows the same totals.

import type { AppState, Cents, ISODate } from "./types";
import { balances, buildLedger, monthSummary, type Entry, type Balances, type MonthSummary } from "./engine";
import { detectSeries, upcoming, type Series, type Upcoming } from "./recurring";
import { planInputs, safeToSpend, runway, type PlanInputs, type SafeToSpend } from "./planning";
import { unusualCharges, subscriptions, recurringChanges, type Alert } from "./insights";
import { friendBalances, repaymentSuggestions } from "./splits";
import { CAT } from "./categories";
import { addDays, fmtMoney, monthKey, monthName, prevMonthKey, sum, addMonths } from "./util";

export interface ReviewItem { key: string; type: "category" | "duplicate" | "transfer"; title: string; detail: string; txnIds: string[]; alertKey?: string }

export interface Model {
  today: ISODate;
  entries: Entry[];
  byId: Map<string, Entry>;
  balances: Balances;
  series: Series[];
  next14: Upcoming[];
  month: MonthSummary;
  plan: PlanInputs;
  safe: SafeToSpend;
  alerts: Alert[];
  review: ReviewItem[];
  subs: ReturnType<typeof subscriptions>;
  changes: ReturnType<typeof recurringChanges>;
  friends: ReturnType<typeof friendBalances>;
  repaySuggestions: ReturnType<typeof repaymentSuggestions>;
  runwayTarget: ISODate;
}

export function defaultRunwayTarget(today: ISODate): ISODate {
  const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
  // end of the current semester: mid-May or mid-December
  if (m <= 5) return `${y}-05-15`;
  if (m <= 12 && today <= `${y}-12-15`) return `${y}-12-15`;
  return `${y + 1}-05-15`;
}

export function computeModel(state: AppState, today: ISODate): Model {
  const entries = buildLedger(state);
  const byId = new Map(entries.map((e) => [e.txn.id, e]));
  const bal = balances(state);
  const series = detectSeries(state, entries, today);
  const mk = monthKey(today);
  const endOfMonth = addDays(addMonths(mk + "-01", 1), -1);
  const restOfMonth = upcoming(state, entries, series, addDays(today, 1), endOfMonth, bal.byId).filter((u) => u.kind === "bill" && u.source !== "card");
  const month = monthSummary(state, entries, mk, today, sum(restOfMonth.map((u) => u.amount)));
  const plan = planInputs(state, entries, series, today, bal.spendableCash, bal.byId);
  const safe = safeToSpend(plan);
  const alerts = unusualCharges(state, entries, series, today);
  const review = reviewQueue(state, entries, alerts, today);
  return {
    today, entries, byId, balances: bal, series,
    next14: plan.events.filter((e) => e.date <= addDays(today, 14)),
    month, plan, safe, alerts, review,
    subs: subscriptions(series), changes: recurringChanges(series, today),
    friends: friendBalances(state), repaySuggestions: repaymentSuggestions(state, entries, today),
    runwayTarget: state.settings.runwayTarget ?? defaultRunwayTarget(today),
  };
}

export function reviewQueue(state: AppState, entries: Entry[], alerts: Alert[], today: ISODate): ReviewItem[] {
  const out: ReviewItem[] = [];
  const since = addDays(today, -90);
  for (const e of entries) {
    if (e.txn.date < since) continue;
    if (e.kind !== "transfer" && e.guess.source !== "user" && e.guess.source !== "rule" && e.guess.confidence < 0.6 && !state.reviewed["cat:" + e.txn.id] && e.kind !== "repayment" && !e.possibleTransferPairId) {
      out.push({ key: "cat:" + e.txn.id, type: "category", title: `${e.merchant}: is "${CAT[e.category].name}" right?`, detail: e.guess.reason, txnIds: [e.txn.id] });
    }
    if (e.possibleTransferPairId && e.txn.amount < 0 && !state.reviewed["xfer:" + e.txn.id]) {
      const other = entries.find((x) => x.txn.id === e.possibleTransferPairId);
      if (other) out.push({ key: "xfer:" + e.txn.id, type: "transfer", title: `Transfer between ${e.account.name} and ${other.account.name}?`, detail: `${fmtMoney(-e.txn.amount)} left ${e.account.name} and the same amount arrived in ${other.account.name}. If it's your own money moving, it isn't spending or income.`, txnIds: [e.txn.id, other.txn.id] });
    }
  }
  for (const a of alerts) if (a.type === "duplicate" && !a.status) out.push({ key: "dup:" + a.key, type: "duplicate", title: a.title, detail: a.detail, txnIds: a.txnIds, alertKey: a.key });
  return out;
}

export { safeToSpend, runway };

// ---------- AI coach context: totals only, never raw transactions or account numbers ----------
export function coachSummary(state: AppState, m: Model): string {
  const mk = monthKey(m.today);
  const months = [mk, prevMonthKey(mk), prevMonthKey(prevMonthKey(mk))];
  const lines: string[] = [];
  lines.push(`Today: ${m.today}. Day ${m.month.daysElapsed} of ${m.month.daysInMonth}.`);
  lines.push(`Spendable cash: ${fmtMoney(m.balances.spendableCash)}. Net worth: ${fmtMoney(m.balances.netWorth)} (own ${fmtMoney(m.balances.assets)}, owe ${fmtMoney(m.balances.debts)}).`);
  for (const a of state.accounts.filter((x) => x.type === "credit")) {
    const st = a.statement ?? {};
    lines.push(`Credit card balance ${fmtMoney(m.balances.byId[a.id] ?? 0)}${st.apr ? `, APR ${st.apr.value}%` : ""}${st.minimumPayment ? `, minimum ${fmtMoney(st.minimumPayment.value)}` : ""}${st.dueDate ? `, due ${st.dueDate.value}` : ""}${a.plannedPayment ? `, planned payment ${fmtMoney(a.plannedPayment)}/mo` : ""}.`);
  }
  lines.push(`Safe to spend until ${m.safe.payday ? "next payday " + m.safe.payday.date : m.safe.horizonEnd}: ${fmtMoney(m.safe.amount)} (buffer ${fmtMoney(m.safe.buffer)}, bills before then ${fmtMoney(m.safe.billsTotal)}).`);
  lines.push(`Everyday burn rate this month: ${fmtMoney(m.month.burnPerDay)}/day. Projected month spending: ${fmtMoney(m.month.projected)}.`);
  months.forEach((k, i) => {
    const s = i === 0 ? m.month : monthSummary(state, m.entries, k, m.today);
    const cats = Object.entries(s.totals.byCategory).filter(([, v]) => v! > 0).sort((a, b) => b[1]! - a[1]!).map(([c, v]) => `${CAT[c as keyof typeof CAT].name} ${fmtMoney(v!)}`).join(", ");
    lines.push(`${monthName(k)}${i === 0 ? " (so far)" : ""}: spent ${fmtMoney(s.totals.spend)}, income ${fmtMoney(s.totals.income)}. By category: ${cats || "none"}.`);
  });
  if (m.month.isCurrent) lines.push(`Same point last month: spent ${fmtMoney(m.month.lastSamePoint.spend)}.`);
  const budgets = Object.entries(state.budgets).map(([c, v]) => `${CAT[c as keyof typeof CAT].name} ${fmtMoney(m.month.totals.byCategory[c as keyof typeof CAT] ?? 0)} of ${fmtMoney(v!)}`);
  lines.push(`Budgets this month: ${budgets.join(", ") || "none set"}.`);
  lines.push(`Subscriptions: ${m.subs.list.map((s) => `${s.name} ${fmtMoney(s.monthly)}/mo`).join(", ") || "none"} (total ${fmtMoney(m.subs.monthly)}/mo, ${fmtMoney(m.subs.yearly)}/yr).`);
  if (m.changes.length) lines.push(`Recent price changes: ${m.changes.map((c) => `${c.name} ${c.text}`).join("; ")}.`);
  const from = addDays(m.today, -89);
  const merch = new Map<string, Cents>();
  for (const e of m.entries) if (e.txn.date >= from && e.spend > 0) merch.set(e.merchant, (merch.get(e.merchant) ?? 0) + e.spend);
  lines.push(`Top merchants (90 days): ${[...merch.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([n, v]) => `${n} ${fmtMoney(v)}`).join(", ")}.`);
  lines.push(`Friends owe: ${fmtMoney(m.friends.total)}${m.friends.people.filter((p) => p.owed > 0).map((p) => ` (${p.name.split(" ")[0]} ${fmtMoney(p.owed)})`).join("")}.`);
  lines.push(`Upcoming 14 days: ${m.next14.map((u) => `${u.name} ${u.kind === "income" ? "+" : "-"}${fmtMoney(u.amount)} on ${u.date}`).join(", ") || "nothing detected"}.`);
  return lines.join("\n");
}
