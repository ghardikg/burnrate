// Spots recurring bills, subscriptions and paychecks, and projects upcoming ones.
// A real payment that arrives is matched to its calendar entry (the series moves on),
// so it is never counted twice.

import type { AppState, CategoryId, Cents, ISODate, Period } from "./types";
import type { Entry } from "./engine";
import { addDays, addMonths, daysBetween, median, sum, toDate } from "./util";
import { isEveryday } from "./categories";

export interface Occurrence { date: ISODate; amount: Cents; txnId: string }
export interface Series {
  key: string;
  name: string;
  mkey: string;
  kind: "bill" | "income";
  isSubscription: boolean;
  category: CategoryId;
  period: Period;
  amount: Cents; // typical (positive), after lasting overrides
  lastAmount: Cents;
  prevAmount?: Cents;
  lastDate: ISODate;
  nextDate: ISODate;
  history: Occurrence[];
  status: "detected" | "confirmed" | "dismissed";
  manual?: boolean;
  fixedPrice: boolean;
  accountId?: string;
}

export interface Upcoming { key: string; name: string; date: ISODate; amount: Cents; kind: "bill" | "income"; category: CategoryId; seriesKey: string; overdue?: boolean; status: Series["status"]; source: "recurring" | "card" | "manual"; accountId?: string }

const PERIOD_DAYS: Record<Period, number> = { weekly: 7, biweekly: 14, semimonthly: 15, monthly: 30, yearly: 365 };
export function periodLabel(p: Period): string { return { weekly: "weekly", biweekly: "every 2 weeks", semimonthly: "twice a month", monthly: "monthly", yearly: "yearly" }[p]; }
export function monthlyCost(amount: Cents, p: Period): Cents { return Math.round(p === "weekly" ? (amount * 52) / 12 : p === "biweekly" ? (amount * 26) / 12 : p === "semimonthly" ? amount * 2 : p === "yearly" ? amount / 12 : amount); }
export function perYear(amount: Cents, p: Period): Cents { return Math.round(p === "weekly" ? amount * 52 : p === "biweekly" ? amount * 26 : p === "semimonthly" ? amount * 24 : p === "yearly" ? amount : amount * 12); }
export function nextAfter(d: ISODate, p: Period, anchorDay?: number): ISODate {
  if (p === "monthly") return addMonths(d, 1, anchorDay);
  if (p === "yearly") return addMonths(d, 12, anchorDay);
  if (p === "semimonthly") { const day = Number(d.slice(8)); return day < 15 ? d.slice(0, 8) + "15" : addMonths(d.slice(0, 8) + "01", 1); }
  return addDays(d, PERIOD_DAYS[p]);
}

const SUB_HINT = /spotify|netflix|hulu|disney|adobe|icloud|apple|youtube|prime|chegg|planet fitness|gym|max|paramount|peacock|audible|notion|chatgpt|openai|claude|dropbox|xbox|playstation|nintendo|duolingo/i;

function classifyPeriod(gaps: number[]): Period | null {
  const m = median(gaps);
  const near = (target: number, tol: number) => gaps.every((g) => Math.abs(g - target) <= tol);
  if (m >= 6 && m <= 8 && near(7, 2)) return "weekly";
  if (m >= 13 && m <= 15 && near(14, 3)) return "biweekly";
  if (m >= 26 && m <= 33 && near(30, 5)) return "monthly";
  if (m >= 355 && m <= 375) return "yearly";
  return null;
}

export function detectSeries(state: AppState, entries: Entry[], today: ISODate): Series[] {
  const groups = new Map<string, Entry[]>();
  for (const e of entries) {
    if (e.kind === "transfer" || e.txn.pending) continue;
    if (e.kind !== "expense" && e.kind !== "income") continue;
    const dir = e.txn.amount < 0 ? "out" : "in";
    const k = `${dir}:${e.mkey}`;
    const g = groups.get(k) ?? [];
    g.push(e);
    groups.set(k, g);
  }
  const out: Series[] = [];
  for (const [key, g] of groups) {
    const list = g.slice().sort((a, b) => (a.txn.date < b.txn.date ? -1 : 1));
    // The statement reader can say "this repeats monthly" even from a single statement.
    const hint = [...list].reverse().find((e) => e.txn.repeats)?.txn.repeats;
    const amounts = list.map((e) => Math.abs(e.txn.amount));
    const med = median(amounts.slice(-4));
    const identical = new Set(amounts.slice(-3)).size === 1;
    const last = list[list.length - 1];
    let period: Period | null = null;
    if (list.length >= 2) {
      // need at least 3 occurrences, or 2 for monthly bills with identical amounts
      const gaps = list.slice(1).map((e, i) => daysBetween(list[i].txn.date, e.txn.date));
      const p = classifyPeriod(gaps.slice(-5));
      const consistent = amounts.slice(-4).every((a) => Math.abs(a - med) <= Math.max(med * 0.25, 300));
      let ok = !!p && (list.length >= 3 || (identical && (p === "monthly" || p === "yearly"))) && (consistent || key.startsWith("in:"));
      if (ok && key.startsWith("out:")) {
        // everyday merchants (coffee, groceries) aren't bills unless the price never changes
        if (isEveryday(last.category) && !identical && !hint) ok = false;
        if (p === "weekly" && !identical && !hint) ok = false;
      }
      if (ok) period = p;
    }
    if (!period && hint) period = hint;
    if (!period) continue;
    if (key.startsWith("in:") && last.category !== "income") continue;
    const tooOld = daysBetween(last.txn.date, today) > PERIOD_DAYS[period] * 2 + 7;
    if (tooOld) continue;
    const ov = state.recurring[key] ?? {};
    const kind: Series["kind"] = key.startsWith("in:") ? "income" : "bill";
    const isSub = kind === "bill" && (last.category === "subscriptions" || (SUB_HINT.test(last.merchant) && period !== "weekly"));
    const lastAmount = Math.abs(last.txn.amount);
    const prevDistinct = [...amounts].reverse().find((a) => a !== lastAmount);
    const fixedPrice = amounts.slice(0, -1).length >= 2 && new Set(amounts.slice(-4, -1)).size === 1;
    const anchor = period === "monthly" ? Number(median(list.slice(-3).map((e) => Number(e.txn.date.slice(8)))).toFixed(0)) : undefined;
    let nextDate = nextAfter(last.txn.date, period, anchor);
    if (ov.dayShift) nextDate = addDays(nextDate, ov.dayShift);
    out.push({
      key, mkey: last.mkey, name: ov.name ?? last.merchant, kind, isSubscription: isSub, category: last.category, period,
      amount: ov.amount ?? (kind === "income" ? Math.round(median(amounts.slice(-3))) : fixedPrice || identical ? lastAmount : Math.round(med)),
      lastAmount, prevAmount: prevDistinct !== undefined && amounts.indexOf(lastAmount) > amounts.lastIndexOf(prevDistinct) ? prevDistinct : undefined,
      lastDate: last.txn.date, nextDate, history: list.map((e) => ({ date: e.txn.date, amount: Math.abs(e.txn.amount), txnId: e.txn.id })),
      status: ov.status ?? "detected", fixedPrice, accountId: last.account.id,
    });
  }
  for (const m of state.manualRecurring) {
    const ov = state.recurring["manual:" + m.id] ?? {};
    out.push({
      key: "manual:" + m.id, mkey: m.id, name: ov.name ?? m.name, kind: m.kind, isSubscription: m.category === "subscriptions", category: m.category, period: m.period,
      amount: ov.amount ?? m.amount, lastAmount: m.amount, lastDate: m.nextDate, nextDate: m.nextDate, history: [], status: ov.status ?? "confirmed", manual: true, fixedPrice: true,
    });
  }
  return out.sort((a, b) => (a.nextDate < b.nextDate ? -1 : 1));
}

/** Expected bills and paychecks from `from` to `to` (inclusive). Missed-but-recent ones show as overdue. */
export function projectSeries(state: AppState, series: Series[], from: ISODate, to: ISODate): Upcoming[] {
  const out: Upcoming[] = [];
  for (const s of series) {
    if (s.status === "dismissed") continue;
    const ov = state.recurring[s.key] ?? {};
    let d = s.nextDate;
    let guard = 0;
    // overdue: expected recently but nothing has posted yet — keep it on the calendar (grace period)
    while (d < from && guard++ < 400) {
      const grace = s.kind === "income" ? 4 : 6;
      if (daysBetween(d, from) <= grace && !(ov.skip ?? []).includes(d)) {
        out.push({ key: s.key + "@" + d, name: s.name, date: from, amount: ov.once?.[d] ?? s.amount, kind: s.kind, category: s.category, seriesKey: s.key, overdue: true, status: s.status, source: s.manual ? "manual" : "recurring" });
      }
      d = nextAfter(d, s.period, s.period === "monthly" ? Number(s.nextDate.slice(8)) : undefined);
    }
    while (d <= to && guard++ < 800) {
      if (!(ov.skip ?? []).includes(d)) out.push({ key: s.key + "@" + d, name: s.name, date: d, amount: ov.once?.[d] ?? s.amount, kind: s.kind, category: s.category, seriesKey: s.key, status: s.status, source: s.manual ? "manual" : "recurring" });
      d = nextAfter(d, s.period, s.period === "monthly" ? Number(s.nextDate.slice(8)) : undefined);
    }
  }
  return out;
}

/** Credit card payments as cash outflows: planned payment (or minimum) on the due date each month. */
export function cardPayments(state: AppState, entries: Entry[], from: ISODate, to: ISODate, balancesById: Record<string, Cents>): Upcoming[] {
  const out: Upcoming[] = [];
  for (const a of state.accounts) {
    if (a.type !== "credit" || a.closed) continue;
    const due = a.statement?.dueDate?.value;
    const planned = a.plannedPayment ?? a.statement?.minimumPayment?.value;
    if (!due || !planned) continue;
    const stmtDate = a.statement?.statementDate?.value;
    const paidSince = stmtDate ? sum(entries.filter((e) => e.account.id === a.id && e.kind === "transfer" && e.txn.amount > 0 && e.txn.date > stmtDate).map((e) => e.txn.amount)) : 0;
    let owedLeft = balancesById[a.id] ?? a.balance;
    let d = due, first = true, guard = 0;
    while (d < from && guard++ < 24) { d = addMonths(d, 1); first = false; }
    while (d <= to && owedLeft > 0 && guard++ < 48) {
      let amt = Math.min(planned, owedLeft);
      if (first) {
        amt = Math.max(0, amt - paidSince);
        const stmtLeft = a.statement?.statementBalance ? Math.max(0, a.statement.statementBalance.value - paidSince) : undefined;
        if (stmtLeft !== undefined && !a.plannedPayment) amt = Math.min(amt, stmtLeft);
      }
      if (amt > 0) out.push({ key: `card:${a.id}@${d}`, name: `${a.name} payment`, date: d, amount: amt, kind: "bill", category: "transfers", seriesKey: `card:${a.id}`, status: "confirmed", source: "card", accountId: a.id });
      owedLeft -= amt; first = false;
      d = addMonths(d, 1, Number(due.slice(8)));
    }
  }
  return out;
}

export function upcoming(state: AppState, entries: Entry[], series: Series[], from: ISODate, to: ISODate, balancesById: Record<string, Cents>): Upcoming[] {
  return [...projectSeries(state, series, from, to), ...cardPayments(state, entries, from, to, balancesById)].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === "income" ? -1 : 1));
}

export function weekdayName(d: ISODate): string { return toDate(d).toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" }); }
