// Safe to spend, runway, what-if and cash shortfall risk.
// Cash projections only use spendable cash. Future everyday spending is counted at
// your current pace; card payments only cover what you already owe, so card
// purchases are never counted twice.

import type { AppState, Cents, ISODate } from "./types";
import type { Entry } from "./engine";
import type { Series, Upcoming } from "./recurring";
import { upcoming } from "./recurring";
import { isEveryday } from "./categories";
import { addDays, daysBetween, hashStr, rng, sum, fmtMoney, fmtDate } from "./util";

export interface Scenario {
  purchase?: { amount: Cents; date: ISODate; label?: string };
  paycheckDelayDays?: number;
  paycheckMissed?: boolean;
  billChange?: { seriesKey: string; amount: Cents };
}
export function scenarioActive(s?: Scenario): boolean {
  return !!s && !!(s.purchase?.amount || s.paycheckDelayDays || s.paycheckMissed || s.billChange);
}

/** Apply a what-if to the upcoming events. Never touches real data. */
export function applyScenario(events: Upcoming[], s: Scenario | undefined, today: ISODate): Upcoming[] {
  if (!s) return events;
  let out = events.map((e) => ({ ...e }));
  if (s.billChange) out = out.map((e) => (e.seriesKey === s.billChange!.seriesKey ? { ...e, amount: s.billChange!.amount } : e));
  const firstPay = out.find((e) => e.kind === "income" && e.date > today);
  if (firstPay) {
    if (s.paycheckMissed) out = out.filter((e) => e !== firstPay);
    else if (s.paycheckDelayDays) firstPay.date = addDays(firstPay.date, s.paycheckDelayDays);
  }
  if (s.purchase?.amount) out.push({ key: "whatif", name: s.purchase.label || "Big purchase", date: s.purchase.date < today ? today : s.purchase.date, amount: s.purchase.amount, kind: "bill", category: "shopping", seriesKey: "whatif", status: "confirmed", source: "manual" });
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.kind === "income" ? -1 : 1));
}

export interface PlanInputs {
  today: ISODate;
  cash: Cents;
  buffer: Cents;
  events: Upcoming[]; // from today to horizon
  dailyPace: Cents; // everyday spending per day at current pace
  paceDays: number;
}

export function planInputs(state: AppState, entries: Entry[], series: Series[], today: ISODate, cash: Cents, balancesById: Record<string, Cents>, horizonDays = 200): PlanInputs {
  const events = upcoming(state, entries, series, today, addDays(today, horizonDays), balancesById);
  const paceDays = 28;
  const from = addDays(today, -paceDays + 1);
  const spent = sum(entries.filter((e) => e.kind !== "transfer" && e.txn.date >= from && e.txn.date <= today).flatMap((e) => e.alloc.filter((a) => isEveryday(a.category)).map((a) => a.amount)));
  return { today, cash, buffer: state.settings.bufferCents, events, dailyPace: Math.max(0, Math.round(spent / paceDays)), paceDays };
}

export interface SafeToSpend {
  amount: Cents; // can be negative (= short)
  cash: Cents; buffer: Cents;
  payday?: Upcoming;
  horizonEnd: ISODate;
  bills: Upcoming[];
  billsTotal: Cents;
  otherIncome: Cents;
  tightestDate: ISODate;
  tightestBalance: Cents;
  perDay: Cents; perWeek: Cents; daysLeft: number;
  assumed: string | null;
}
export function safeToSpend(p: PlanInputs, scenario?: Scenario): SafeToSpend {
  const events = applyScenario(p.events, scenario, p.today);
  const payday = events.find((e) => e.kind === "income" && e.date > p.today && e.amount >= 2000 && !e.overdue);
  const horizonEnd = payday ? payday.date : addDays(p.today, 30);
  const before = events.filter((e) => e.date < horizonEnd && e.date >= p.today);
  const bills = before.filter((e) => e.kind === "bill");
  let run = p.cash, min = p.cash, minDate = p.today;
  for (const e of before) {
    run += e.kind === "income" ? e.amount : -e.amount;
    if (run < min) { min = run; minDate = e.date; }
  }
  const amount = min - p.buffer;
  const daysLeft = Math.max(1, daysBetween(p.today, horizonEnd));
  return {
    amount, cash: p.cash, buffer: p.buffer, payday, horizonEnd, bills, billsTotal: sum(bills.map((b) => b.amount)),
    otherIncome: sum(before.filter((e) => e.kind === "income").map((e) => e.amount)),
    tightestDate: minDate, tightestBalance: min,
    perDay: Math.max(0, Math.floor(amount / daysLeft)), perWeek: Math.max(0, Math.floor((amount / daysLeft) * 7)), daysLeft,
    assumed: payday ? null : "No upcoming paycheck found, so this looks 30 days ahead.",
  };
}

export interface RunwayDay { date: ISODate; balance: Cents; events: Upcoming[] }
export interface Runway {
  days: RunwayDay[];
  target: ISODate;
  runsOutOn?: ISODate;
  endBalance: Cents;
  crunch?: { date: ISODate; balance: Cents; cause: string };
  lowest: { date: ISODate; balance: Cents };
  dailyPace: Cents;
}
export function runway(p: PlanInputs, target: ISODate, scenario?: Scenario): Runway {
  const events = applyScenario(p.events, scenario, p.today);
  const byDate = new Map<ISODate, Upcoming[]>();
  for (const e of events) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
  const days: RunwayDay[] = [];
  let bal = p.cash, runsOutOn: ISODate | undefined, crunch: Runway["crunch"];
  let lowest = { date: p.today, balance: p.cash };
  const n = Math.max(1, daysBetween(p.today, target));
  for (let i = 0; i <= n; i++) {
    const d = addDays(p.today, i);
    const ev = byDate.get(d) ?? [];
    if (i > 0) bal -= p.dailyPace;
    for (const e of ev) bal += e.kind === "income" ? e.amount : -e.amount;
    days.push({ date: d, balance: bal, events: ev });
    if (bal < lowest.balance) lowest = { date: d, balance: bal };
    if (!crunch && bal < p.buffer) {
      const bigBill = ev.filter((e) => e.kind === "bill").sort((a, b) => b.amount - a.amount)[0];
      crunch = { date: d, balance: bal, cause: bigBill ? `${bigBill.name} on ${fmtDate(d)} (${fmtMoney(bigBill.amount)}) dips you below your ${fmtMoney(p.buffer, { cents: false })} buffer.` : `At your current pace of ${fmtMoney(p.dailyPace)}/day, you dip below your ${fmtMoney(p.buffer, { cents: false })} buffer around ${fmtDate(d)}.` };
    }
    if (!runsOutOn && bal < 0) runsOutOn = d;
  }
  return { days, target, runsOutOn, endBalance: bal, crunch, lowest, dailyPace: p.dailyPace };
}

// ---------------- Cash shortfall risk (Monte Carlo) ----------------
export interface RiskResult {
  ok: true;
  probability: number; // 0..1
  sims: number;
  weeksOfHistory: number;
  horizonEnd: ISODate;
  bands: { date: ISODate; p10: Cents; p50: Cents; p90: Cents }[];
  lowest: { date: ISODate; balance: Cents }; // median path's lowest point
  riskiestDay?: { date: ISODate; share: number };
  buffer: Cents;
}
export type RiskOutcome = RiskResult | { ok: false; reason: string; weeksOfHistory: number };

export function shortfallRisk(entries: Entry[], p: PlanInputs, horizonEnd: ISODate, owedByFriends: Cents[], scenario?: Scenario, sims = 1000): RiskOutcome {
  const dated = entries.filter((e) => e.kind !== "transfer").map((e) => e.txn.date);
  const earliest = dated.reduce((m, d) => (d < m ? d : m), p.today);
  const historyDays = Math.min(daysBetween(earliest, p.today), 16 * 7);
  const weeksOfHistory = Math.floor(historyDays / 7);
  if (historyDays < 56) return { ok: false, reason: `Needs at least 8 weeks of history. You have ${weeksOfHistory}.`, weeksOfHistory };
  // daily everyday spending history (complete days only)
  const start = addDays(p.today, -weeksOfHistory * 7);
  const daily = Array(weeksOfHistory * 7).fill(0) as number[];
  for (const e of entries) {
    if (e.kind === "transfer" || e.txn.date < start || e.txn.date >= p.today) continue;
    const i = daysBetween(start, e.txn.date);
    for (const a of e.alloc) if (isEveryday(a.category)) daily[i] += a.amount;
  }
  const events = applyScenario(p.events, scenario, p.today).filter((e) => e.date <= horizonEnd);
  const n = Math.max(1, daysBetween(p.today, horizonEnd)) + 1;
  const rand = rng(hashStr(p.today + JSON.stringify(scenario ?? {}) + p.cash));
  const paths: Float64Array[] = [];
  let hits = 0;
  const belowByDay = new Array(n).fill(0);
  for (let s = 0; s < sims; s++) {
    const path = new Float64Array(n);
    // paychecks may be late or missed; friends may or may not pay back
    const shifted: { day: number; amount: Cents; income: boolean }[] = [];
    for (const e of events) {
      let day = daysBetween(p.today, e.date);
      if (e.kind === "income") {
        const r = rand();
        if (r < 0.03) continue; // missed
        if (r < 0.15) day += 1 + Math.floor(rand() * 4); // late 1–4 days
      }
      if (day < n) shifted.push({ day: Math.max(0, day), amount: e.amount, income: e.kind === "income" });
    }
    for (const owed of owedByFriends) if (owed > 0 && rand() < 0.4) shifted.push({ day: Math.floor(rand() * n), amount: owed, income: true });
    let bal = p.cash, hit = false;
    let wk = Math.floor(rand() * weeksOfHistory);
    for (let d = 0; d < n; d++) {
      if (d % 7 === 0) wk = Math.floor(rand() * weeksOfHistory); // block bootstrap by week
      if (d > 0) bal -= daily[wk * 7 + (d % 7)];
      for (const ev of shifted) if (ev.day === d) bal += ev.income ? ev.amount : -ev.amount;
      path[d] = bal;
      if (bal < p.buffer) { belowByDay[d]++; hit = true; }
    }
    if (hit) hits++;
    paths.push(path);
  }
  const bands: RiskResult["bands"] = [];
  const col = new Float64Array(sims);
  for (let d = 0; d < n; d++) {
    for (let s = 0; s < sims; s++) col[s] = paths[s][d];
    col.sort();
    bands.push({ date: addDays(p.today, d), p10: Math.round(col[Math.floor(sims * 0.1)]), p50: Math.round(col[Math.floor(sims * 0.5)]), p90: Math.round(col[Math.floor(sims * 0.9)]) });
  }
  const lowestBand = bands.reduce((m, b) => (b.p50 < m.p50 ? b : m), bands[0]);
  let riskiest: RiskResult["riskiestDay"];
  belowByDay.forEach((c, d) => { if (c > 0 && (!riskiest || c / sims > riskiest.share)) riskiest = { date: addDays(p.today, d), share: c / sims }; });
  return { ok: true, probability: hits / sims, sims, weeksOfHistory, horizonEnd, bands, lowest: { date: lowestBand.date, balance: lowestBand.p50 }, riskiestDay: riskiest, buffer: p.buffer };
}
