import type { AlertStatus, AppState, CategoryId, Cents, ISODate } from "./types";
import type { Entry } from "./engine";
import { totals, monthRange } from "./engine";
import type { Series } from "./recurring";
import { monthlyCost, periodLabel, perYear } from "./recurring";
import { CAT } from "./categories";
import { addDays, daysBetween, daysInMonth, fmtDate, fmtMoney, median, monthKey, monthName, prevMonthKey, sum } from "./util";

export interface Alert {
  key: string;
  type: "duplicate" | "large" | "price";
  title: string;
  detail: string;
  date: ISODate;
  mkey: string;
  merchant: string;
  txnIds: string[];
  evidence: { date: ISODate; amount: Cents; txnId?: string }[];
  status?: AlertStatus;
}

export function unusualCharges(state: AppState, entries: Entry[], series: Series[], today: ISODate): Alert[] {
  const since = addDays(today, -60);
  const muted = new Set(state.mutedMerchants);
  const out: Alert[] = [];
  const expenses = entries.filter((e) => e.kind === "expense" && e.txn.amount < 0);

  // Possible duplicates: same merchant + amount within 3 days. Pending→posted pairs were already
  // merged into one record and re-imports never create a second record, so neither can show up here.
  const recent = expenses.filter((e) => e.txn.date >= since).sort((a, b) => (a.txn.date < b.txn.date ? -1 : 1));
  const seen = new Set<string>();
  for (let i = 0; i < recent.length; i++) {
    for (let j = i + 1; j < recent.length; j++) {
      const a = recent[i], b = recent[j];
      if (daysBetween(a.txn.date, b.txn.date) > 3) break;
      if (a.mkey !== b.mkey || a.txn.amount !== b.txn.amount) continue;
      if (a.txn.pending !== b.txn.pending && a.account.id === b.account.id) continue; // a hold and its posting
      const key = `dup:${a.txn.id}:${b.txn.id}`;
      if (seen.has(a.txn.id) || seen.has(b.txn.id)) continue;
      seen.add(a.txn.id); seen.add(b.txn.id);
      out.push({
        key, type: "duplicate", title: `Possible duplicate at ${a.merchant}`,
        detail: `Two charges of ${fmtMoney(-a.txn.amount)} on ${fmtDate(a.txn.date)} and ${fmtDate(b.txn.date)}. If you only bought once, it may be worth checking with the merchant.`,
        date: b.txn.date, mkey: a.mkey, merchant: a.merchant, txnIds: [a.txn.id, b.txn.id],
        evidence: [a, b].map((e) => ({ date: e.txn.date, amount: -e.txn.amount, txnId: e.txn.id })),
      });
    }
  }

  // Bigger than usual: needs 4+ earlier purchases at the merchant.
  const byM = new Map<string, Entry[]>();
  for (const e of expenses) byM.set(e.mkey, [...(byM.get(e.mkey) ?? []), e]);
  for (const [, list] of byM) {
    const sorted = list.slice().sort((a, b) => (a.txn.date < b.txn.date ? -1 : 1));
    sorted.forEach((e, i) => {
      if (e.txn.date < since) return;
      const prior = sorted.slice(0, i);
      if (prior.length < 4) return;
      const amounts = prior.map((p) => -p.txn.amount);
      const med = median(amounts);
      const amt = -e.txn.amount;
      if (amt >= med * 2.5 && amt - med >= 4000 && amt > Math.max(...amounts) * 1.5) {
        out.push({
          key: `large:${e.txn.id}`, type: "large", title: `Bigger than usual at ${e.merchant}`,
          detail: `${fmtMoney(amt)} is about ${(amt / med).toFixed(1)}× your usual ${fmtMoney(Math.round(med))} there.`,
          date: e.txn.date, mkey: e.mkey, merchant: e.merchant, txnIds: [e.txn.id],
          evidence: prior.slice(-6).map((p) => ({ date: p.txn.date, amount: -p.txn.amount, txnId: p.txn.id })),
        });
      }
    });
  }

  // Price went up on a fixed-price subscription
  for (const s of series) {
    if (s.kind !== "bill" || !s.fixedPrice || s.prevAmount === undefined || s.lastAmount <= s.prevAmount || s.lastDate < since) continue;
    const last = s.history[s.history.length - 1];
    out.push({
      key: `price:${s.key}:${s.lastDate}`, type: "price", title: `${s.name} price went up`,
      detail: `${fmtMoney(s.prevAmount)} → ${fmtMoney(s.lastAmount)} ${periodLabel(s.period)}: ${fmtMoney(s.lastAmount - s.prevAmount, { sign: true })}, ${fmtMoney(perYear(s.lastAmount - s.prevAmount, s.period))} more per year.`,
      date: s.lastDate, mkey: s.mkey, merchant: s.name, txnIds: [last.txnId],
      evidence: s.history.slice(-6).map((h) => ({ date: h.date, amount: h.amount, txnId: h.txnId })),
    });
  }
  return out.filter((a) => !muted.has(a.mkey)).map((a) => ({ ...a, status: state.alertStates[a.key] })).sort((a, b) => (a.date < b.date ? 1 : -1));
}

export interface PriceChange { key: string; name: string; from: Cents; to: Cents; period: Series["period"]; perYear: Cents; date: ISODate; text: string }
export function recurringChanges(series: Series[], today: ISODate): PriceChange[] {
  return series
    .filter((s) => s.kind === "bill" && s.fixedPrice && s.prevAmount !== undefined && s.prevAmount !== s.lastAmount && daysBetween(s.lastDate, today) <= 90)
    .map((s) => {
      const diff = s.lastAmount - s.prevAmount!;
      return { key: s.key, name: s.name, from: s.prevAmount!, to: s.lastAmount, period: s.period, perYear: perYear(diff, s.period), date: s.lastDate, text: `${fmtMoney(s.prevAmount!)} → ${fmtMoney(s.lastAmount)} ${periodLabel(s.period)}: ${fmtMoney(diff, { sign: true })}, ${fmtMoney(Math.abs(perYear(diff, s.period)))} ${diff > 0 ? "more" : "less"} per year` };
    });
}

export interface Subscription { key: string; name: string; amount: Cents; period: Series["period"]; monthly: Cents; yearly: Cents; nextDate: ISODate; status: Series["status"]; category: CategoryId }
export function subscriptions(series: Series[]): { list: Subscription[]; monthly: Cents; yearly: Cents } {
  const list = series.filter((s) => s.kind === "bill" && s.isSubscription && s.status !== "dismissed").map((s) => ({ key: s.key, name: s.name, amount: s.amount, period: s.period, monthly: monthlyCost(s.amount, s.period), yearly: perYear(s.amount, s.period), nextDate: s.nextDate, status: s.status, category: s.category }));
  list.sort((a, b) => b.monthly - a.monthly);
  return { list, monthly: sum(list.map((s) => s.monthly)), yearly: sum(list.map((s) => s.yearly)) };
}

// ---------- ready-made spending questions ----------
export interface Question { id: string; text: string }
export interface Answer { headline: string; detail: string; txnIds: string[] }

export function questionList(entries: Entry[], today: ISODate): Question[] {
  const mk = monthKey(today);
  const top = Object.entries(totals(entries, mk + "-01", today).byCategory).filter(([c, v]) => v! > 0 && c !== "housing").sort((a, b) => b[1]! - a[1]!).slice(0, 3).map(([c]) => c as CategoryId);
  const base: Question[] = [
    { id: "cat:groceries", text: "How much did I spend on groceries?" },
    { id: "cat:dining", text: "How much did I spend eating out?" },
    { id: "compare", text: "Am I spending more than last month?" },
    { id: "biggest", text: "What were my biggest purchases this month?" },
    { id: "subs", text: "How much do my subscriptions cost?" },
    { id: "merchant:top", text: "Where do I spend the most?" },
    { id: "weekend", text: "Do I spend more on weekends?" },
  ];
  for (const c of top) if (!base.some((q) => q.id === "cat:" + c)) base.push({ id: "cat:" + c, text: `How much did I spend on ${CAT[c].name.toLowerCase()}?` });
  return base;
}

export function answerQuestion(id: string, entries: Entry[], series: Series[], today: ISODate): Answer {
  const mk = monthKey(today);
  const [mFrom] = monthRange(mk);
  const day = Number(today.slice(8));
  const pm = prevMonthKey(mk);
  const pmSame = `${pm}-${String(Math.min(day, daysInMonth(pm))).padStart(2, "0")}`;
  const inRange = (e: Entry, from: ISODate, to: ISODate) => e.txn.date >= from && e.txn.date <= to && e.kind !== "transfer";
  const fair = `Compared with ${monthName(pm)} 1–${Math.min(day, daysInMonth(pm))}, the same number of days.`;
  if (id.startsWith("cat:")) {
    const c = id.slice(4) as CategoryId;
    const now = entries.filter((e) => inRange(e, mFrom, today) && e.alloc.some((a) => a.category === c));
    const amt = (list: Entry[]) => sum(list.flatMap((e) => e.alloc.filter((a) => a.category === c).map((a) => a.amount)));
    const thisAmt = amt(now), lastAmt = amt(entries.filter((e) => inRange(e, pm + "-01", pmSame)));
    const diff = thisAmt - lastAmt;
    return { headline: `${fmtMoney(thisAmt)} on ${CAT[c].name.toLowerCase()} so far in ${monthName(mk)}`, detail: `${lastAmt === 0 ? "Nothing in the same days last month." : `${diff >= 0 ? "Up" : "Down"} ${fmtMoney(Math.abs(diff))} from ${fmtMoney(lastAmt)}.`} ${fair} ${now.length} transactions.`, txnIds: now.map((e) => e.txn.id) };
  }
  if (id === "compare") {
    const a = totals(entries, mFrom, today), b = totals(entries, pm + "-01", pmSame);
    const diff = a.spend - b.spend;
    const cats = (Object.keys({ ...a.byCategory, ...b.byCategory }) as CategoryId[]).map((c) => ({ c, d: (a.byCategory[c] ?? 0) - (b.byCategory[c] ?? 0) })).sort((x, y) => Math.abs(y.d) - Math.abs(x.d)).slice(0, 2);
    return { headline: diff > 0 ? `Yes, ${fmtMoney(diff)} more than this point last month` : `No, ${fmtMoney(-diff)} less than this point last month`, detail: `${fmtMoney(a.spend)} vs ${fmtMoney(b.spend)}. Biggest changes: ${cats.map((x) => `${CAT[x.c].name} ${fmtMoney(x.d, { sign: true })}`).join(", ")}. ${fair}`, txnIds: [] };
  }
  if (id === "biggest") {
    const list = entries.filter((e) => inRange(e, mFrom, today) && e.spend > 0).sort((a, b) => b.spend - a.spend).slice(0, 5);
    return { headline: list.length ? `${list[0].merchant}, ${fmtMoney(list[0].spend)}, was the biggest` : "No purchases yet this month", detail: list.map((e) => `${e.merchant} ${fmtMoney(e.spend)}`).join(" · "), txnIds: list.map((e) => e.txn.id) };
  }
  if (id === "subs") {
    const s = subscriptions(series);
    return { headline: `${fmtMoney(s.monthly)} a month, ${fmtMoney(s.yearly)} a year`, detail: s.list.map((x) => `${x.name} ${fmtMoney(x.monthly)}/mo`).join(" · ") || "No subscriptions spotted yet.", txnIds: [] };
  }
  if (id === "merchant:top") {
    const from = addDays(today, -89);
    const by = new Map<string, { name: string; amt: Cents; ids: string[] }>();
    for (const e of entries) if (inRange(e, from, today) && e.spend > 0 && !["housing", "bills"].includes(e.category)) { const v = by.get(e.mkey) ?? { name: e.merchant, amt: 0, ids: [] }; v.amt += e.spend; v.ids.push(e.txn.id); by.set(e.mkey, v); }
    const top = [...by.values()].sort((a, b) => b.amt - a.amt).slice(0, 5);
    return { headline: top.length ? `${top[0].name}: ${fmtMoney(top[0].amt)} in the last 90 days` : "Not enough spending yet", detail: top.map((t) => `${t.name} ${fmtMoney(t.amt)}`).join(" · ") + " (rent and bills left out).", txnIds: top[0]?.ids ?? [] };
  }
  if (id === "weekend") {
    const from = addDays(today, -55);
    let we = 0, wd = 0;
    for (const e of entries) if (inRange(e, from, today)) { const dow = new Date(e.txn.date + "T00:00:00Z").getUTCDay(); for (const a of e.alloc) if (CAT[a.category].everyday) { if (dow === 0 || dow === 6) we += a.amount; else wd += a.amount; } }
    const weDay = we / 16, wdDay = wd / 40;
    return { headline: weDay > wdDay ? `Yes, about ${fmtMoney(Math.round(weDay))} a weekend day vs ${fmtMoney(Math.round(wdDay))} on weekdays` : `No, about ${fmtMoney(Math.round(weDay))} a weekend day vs ${fmtMoney(Math.round(wdDay))} on weekdays`, detail: "Everyday spending over the last 8 weeks (rent, bills and subscriptions left out).", txnIds: [] };
  }
  return { headline: "", detail: "", txnIds: [] };
}
