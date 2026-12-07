// The ledger: one classification of every transaction that every page uses.
// "spend" is MY spending (after friends' shares and refunds). "income" excludes
// transfers, card payments, friends paying me back and refunds.

import type { Account, AppState, CategoryId, Cents, ISODate, Txn } from "./types";
import { CAT, isEveryday } from "./categories";
import { cleanMerchant, merchantKey } from "./merchant";
import { guessCategory, isInterestOrDividend, TRANSFER_RE, type CategoryGuess } from "./categorize";
import { addDays, allocate, daysBetween, daysInMonth, monthKey, prevMonthKey, sum } from "./util";

export type Kind = "expense" | "income" | "refund" | "transfer" | "repayment" | "mixed";

export interface Entry {
  txn: Txn;
  account: Account;
  merchant: string;
  mkey: string;
  guess: CategoryGuess;
  category: CategoryId;
  kind: Kind;
  transferReason?: string;
  transferPairId?: string;
  possibleTransferPairId?: string;
  /** My spending: positive = spent, negative = refunded. */
  spend: Cents;
  income: Cents;
  /** Spending by category; sums to `spend`. */
  alloc: { category: CategoryId; amount: Cents }[];
  othersShare: Cents;
  repaid: Cents;
  refunded: Cents;
  splitId?: string;
  refundId?: string;
}

const P2P = /\b(VENMO|ZELLE|CASH ?APP|SQUARE CASH|PAYPAL)\b/i;

export function isAsset(a: Account): boolean { return a.type === "checking" || a.type === "savings" || a.type === "cash" || a.type === "investment"; }
export function isDebt(a: Account): boolean { return a.type === "credit" || a.type === "loan"; }

export function buildLedger(state: AppState): Entry[] {
  const accounts = new Map(state.accounts.map((a) => [a.id, a]));
  const rules = new Map(state.rules.map((r) => [r.merchantKey, r]));
  const txns = state.txns.filter((t) => !t.removed && accounts.has(t.accountId));

  // --- transfers between my own accounts ---
  const BILL_PAYEE = /\b(ELECTRIC|POWER|ENERGY|GAS CO|WATER|UTILIT\w*|INTERNET|WIFI|COMCAST|XFINITY|SPECTRUM|VERIZON|AT&T|T-MOBILE|WIRELESS|INSURANCE|GEICO|PROGRESSIVE|RENT|APARTMENTS?|LEASING)\b/i;
  const transfer = new Map<string, { reason: string; pair?: string }>();
  const possible = new Map<string, string>();
  const looksTransfer = (t: Txn) => {
    const a = accounts.get(t.accountId)!;
    if (isInterestOrDividend(t)) return false;
    if (/^(TRANSFER_|LOAN_PAYMENTS)/.test(t.bankCategory ?? "") && !P2P.test(t.rawName)) return true;
    if (P2P.test(t.rawName)) return false;
    // "CITY POWER AUTOPAY" is a bill, not money moving between my own accounts.
    if (t.amount < 0 && !isDebt(a) && !/CARD|CREDIT|LOAN|SAVINGS|CHECKING|BROKERAGE/i.test(t.rawName)
      && (BILL_PAYEE.test(t.rawName) || ["bills", "housing", "subscriptions"].includes(t.suggestedCategory ?? ""))) return false;
    if (isDebt(a) && t.amount > 0 && /PAYMENT|THANK YOU|AUTOPAY|PMT/i.test(t.rawName)) return true;
    return TRANSFER_RE.test(t.rawName);
  };
  const flagged = new Set(txns.filter(looksTransfer).map((t) => t.id));
  // pair opposite amounts on different own accounts within 3 days
  const sorted = [...txns].sort((a, b) => (a.date < b.date ? -1 : 1));
  const used = new Set<string>();
  for (const t of sorted) {
    if (t.amount >= 0 || used.has(t.id) || t.userTransfer === false || isInterestOrDividend(t)) continue;
    let best: Txn | undefined, bestD = 99;
    for (const u of sorted) {
      if (u.amount !== -t.amount || u.accountId === t.accountId || used.has(u.id) || u.userTransfer === false || isInterestOrDividend(u)) continue;
      const d = Math.abs(daysBetween(t.date, u.date));
      if (d <= 3 && d < bestD) { best = u; bestD = d; }
    }
    if (!best) continue;
    const confident = flagged.has(t.id) || flagged.has(best.id) || t.userTransfer === true || best.userTransfer === true;
    if (confident || (!P2P.test(t.rawName) && !P2P.test(best.rawName))) {
      used.add(t.id); used.add(best.id);
      if (confident) {
        const fromA = accounts.get(t.accountId)!, toA = accounts.get(best.accountId)!;
        const reason = isDebt(toA) ? `Payment from ${fromA.name} to ${toA.name}. The purchases on the card already counted as spending.` : `Money moved from ${fromA.name} to ${toA.name}.`;
        transfer.set(t.id, { reason, pair: best.id });
        transfer.set(best.id, { reason, pair: t.id });
      } else {
        possible.set(t.id, best.id); possible.set(best.id, t.id);
      }
    }
  }
  for (const t of txns) {
    if (t.userTransfer === true && !transfer.has(t.id)) transfer.set(t.id, { reason: "You marked this as a transfer between your own accounts." });
    else if (t.userTransfer !== false && !transfer.has(t.id) && flagged.has(t.id)) {
      const a = accounts.get(t.accountId)!;
      transfer.set(t.id, { reason: isDebt(a) && t.amount > 0 ? "A payment toward this card. The purchases already counted as spending." : t.amount < 0 && /CARD|CREDIT|AUTOPAY|PAYMENT/i.test(t.rawName) ? "A credit card payment. The purchases already counted as spending." : "Looks like money moving between your own accounts." });
    }
  }

  // --- links: friend splits, repayments, refunds ---
  const splitByTxn = new Map(state.splits.filter((s) => s.txnId).map((s) => [s.txnId!, s]));
  const repaidByTxn = new Map<string, Cents>();
  for (const r of state.repayments) if (r.txnId) repaidByTxn.set(r.txnId, (repaidByTxn.get(r.txnId) ?? 0) + r.amount);
  const refundIn = new Map<string, { refundId: string; amount: Cents; category: CategoryId }[]>();
  const refundByTxn = new Map(state.refunds.map((r) => [r.txnId, r]));

  const entries: Entry[] = [];
  const pre = new Map<string, { guess: CategoryGuess; merchant: string }>();
  for (const t of txns) {
    const merchant = t.userMerchant ?? t.merchantName ?? cleanMerchant(t.rawName);
    pre.set(t.id, { merchant, guess: guessCategory(t, merchant, rules, accounts.get(t.accountId)) });
  }
  // A credit at a merchant you've bought from before is a refund in that purchase's category.
  const lastCat = new Map<string, CategoryId>();
  for (const t of [...txns].sort((a, b) => (a.date < b.date ? -1 : 1))) {
    const p = pre.get(t.id)!;
    if (t.amount < 0 && p.guess.category !== "transfers") lastCat.set(merchantKey(p.merchant), p.guess.category);
    else if (t.amount > 0 && (p.guess.source === "default" || (p.guess.source === "keyword" && p.guess.category !== "income")) && lastCat.has(merchantKey(p.merchant))) {
      const c = lastCat.get(merchantKey(p.merchant))!;
      pre.set(t.id, { ...p, guess: { category: c, source: "merchant", confidence: 0.85, reason: `Money back from ${p.merchant}, where you've shopped before, so it's treated as a refund in ${CAT[c].name}.` } });
    }
  }
  for (const r of state.refunds) {
    const orig = pre.get(r.txnId);
    for (const rec of r.received) {
      const list = refundIn.get(rec.txnId) ?? [];
      list.push({ refundId: r.id, amount: rec.amount, category: orig?.guess.category ?? "other" });
      refundIn.set(rec.txnId, list);
    }
  }

  for (const t of txns) {
    const account = accounts.get(t.accountId)!;
    const { merchant, guess } = pre.get(t.id)!;
    const e: Entry = { txn: t, account, merchant, mkey: merchantKey(merchant), guess, category: guess.category, kind: "expense", spend: 0, income: 0, alloc: [], othersShare: 0, repaid: 0, refunded: 0 };
    const tr = transfer.get(t.id);
    if (tr) {
      e.kind = "transfer"; e.category = "transfers"; e.transferReason = tr.reason; e.transferPairId = tr.pair;
      entries.push(e); continue;
    }
    if (possible.has(t.id)) e.possibleTransferPairId = possible.get(t.id);
    if (t.amount < 0) {
      const gross = -t.amount;
      const split = splitByTxn.get(t.id);
      const others = split ? Math.min(gross, sum(split.shares.map((s) => s.amount))) : 0;
      const mine = gross - others;
      e.othersShare = others; e.splitId = split?.id; e.spend = mine;
      if (t.parts?.length && sum(t.parts.map((p) => p.amount)) === gross) {
        const amounts = allocate(mine, t.parts.map((p) => p.amount));
        e.alloc = t.parts.map((p, i) => ({ category: p.category, amount: amounts[i] })).filter((x) => x.amount !== 0);
        if (!t.userCategory) e.category = t.parts.slice().sort((a, b) => b.amount - a.amount)[0].category;
      } else {
        if (e.category === "income" || e.category === "transfers") e.category = "other";
        e.alloc = [{ category: e.category, amount: mine }];
      }
      e.kind = "expense";
      if (refundByTxn.has(t.id)) e.refundId = refundByTxn.get(t.id)!.id;
    } else if (t.amount > 0) {
      let left = t.amount;
      const rep = Math.min(left, repaidByTxn.get(t.id) ?? 0);
      e.repaid = rep; left -= rep;
      const refs = refundIn.get(t.id) ?? [];
      for (const r of refs) {
        const amt = Math.min(left, r.amount);
        if (amt <= 0) continue;
        e.alloc.push({ category: r.category, amount: -amt });
        e.refunded += amt; left -= amt; e.refundId = r.refundId;
      }
      if (left > 0) {
        if (e.category === "income") e.income = left;
        else { const c = e.category === "transfers" ? "other" : e.category; e.alloc.push({ category: c, amount: -left }); e.refunded += left; }
      }
      e.spend = sum(e.alloc.map((x) => x.amount));
      const parts = [e.repaid > 0, e.refunded > 0, e.income > 0].filter(Boolean).length;
      e.kind = parts > 1 ? "mixed" : e.repaid > 0 ? "repayment" : e.refunded > 0 ? "refund" : "income";
      if (e.kind === "repayment") e.category = "income"; // shown as money in, but not counted
      if (e.kind === "refund" && refs.length) e.category = refs[0].category;
    }
    entries.push(e);
  }
  entries.sort((a, b) => (a.txn.date === b.txn.date ? (b.txn.createdAt ?? "").localeCompare(a.txn.createdAt ?? "") || b.txn.id.localeCompare(a.txn.id) : a.txn.date < b.txn.date ? 1 : -1));
  return entries;
}

// ---------- balances ----------
export function accountBalance(a: Account, state: AppState): Cents {
  if (a.balanceMode === "reported") return a.balance;
  const flow = sum(state.txns.filter((t) => t.accountId === a.id && !t.removed).map((t) => t.amount));
  return isDebt(a) ? a.balance - flow : a.balance + flow;
}
export interface Balances { byId: Record<string, Cents>; assets: Cents; debts: Cents; netWorth: Cents; spendableCash: Cents }
export function balances(state: AppState): Balances {
  const byId: Record<string, Cents> = {};
  let assets = 0, debts = 0, spendableCash = 0;
  for (const a of state.accounts) {
    if (a.closed) continue;
    const b = accountBalance(a, state);
    byId[a.id] = b;
    if (isDebt(a)) debts += b; else assets += b;
    if (a.spendable && !isDebt(a) && a.type !== "investment") spendableCash += b;
  }
  return { byId, assets, debts, netWorth: assets - debts, spendableCash };
}

// ---------- period totals ----------
export interface Totals { spend: Cents; income: Cents; net: Cents; everyday: Cents; byCategory: Partial<Record<CategoryId, Cents>>; count: number }
export function totals(entries: Entry[], from: ISODate, to: ISODate): Totals {
  const byCategory: Partial<Record<CategoryId, Cents>> = {};
  let spend = 0, income = 0, everyday = 0, count = 0;
  for (const e of entries) {
    if (e.txn.date < from || e.txn.date > to) continue;
    if (e.kind === "transfer") continue;
    count++;
    spend += e.spend; income += e.income;
    for (const al of e.alloc) {
      byCategory[al.category] = (byCategory[al.category] ?? 0) + al.amount;
      if (isEveryday(al.category)) everyday += al.amount;
    }
  }
  return { spend, income, net: income - spend, everyday, byCategory, count };
}

export function monthRange(mk: string): [ISODate, ISODate] { return [mk + "-01", `${mk}-${String(daysInMonth(mk)).padStart(2, "0")}`]; }

export interface MonthSummary {
  month: string; isCurrent: boolean; daysElapsed: number; daysInMonth: number;
  totals: Totals;
  /** Same number of days last month, for a fair comparison. */
  lastSamePoint: Totals;
  lastFull: Totals;
  burnPerDay: Cents;
  projected: Cents;
  top: { category: CategoryId; amount: Cents }[];
  budgetTotal: Cents; budgetSpent: Cents;
}
export function monthSummary(state: AppState, entries: Entry[], mk: string, today: ISODate, upcomingBillsThisMonth = 0): MonthSummary {
  const [from, to] = monthRange(mk);
  const isCurrent = monthKey(today) === mk;
  const dim = daysInMonth(mk);
  const daysElapsed = isCurrent ? Number(today.slice(8, 10)) : today < from ? 0 : dim;
  const end = isCurrent ? today : to;
  const t = totals(entries, from, end);
  const pm = prevMonthKey(mk);
  const [pf, pt] = monthRange(pm);
  const lastSamePoint = totals(entries, pf, addDays(pf, Math.min(daysElapsed, daysInMonth(pm)) - 1));
  const lastFull = totals(entries, pf, pt);
  const burnPerDay = daysElapsed > 0 ? Math.round(t.everyday / daysElapsed) : 0;
  const projected = isCurrent ? t.spend + burnPerDay * (dim - daysElapsed) + upcomingBillsThisMonth : t.spend;
  const top = Object.entries(t.byCategory).map(([category, amount]) => ({ category: category as CategoryId, amount: amount! })).filter((x) => x.amount > 0).sort((a, b) => b.amount - a.amount);
  const budgetCats = Object.keys(state.budgets) as CategoryId[];
  const budgetTotal = sum(budgetCats.map((c) => state.budgets[c] ?? 0));
  const budgetSpent = sum(budgetCats.map((c) => Math.max(0, t.byCategory[c] ?? 0)));
  return { month: mk, isCurrent, daysElapsed, daysInMonth: dim, totals: t, lastSamePoint, lastFull, burnPerDay, projected, top, budgetTotal, budgetSpent };
}

/** Running cumulative spending per day of month, for the pace chart. */
export function dailyCumulative(entries: Entry[], mk: string, uptoDay: number): Cents[] {
  const [from] = monthRange(mk);
  const daily = Array(daysInMonth(mk)).fill(0) as number[];
  for (const e of entries) {
    if (e.kind === "transfer" || monthKey(e.txn.date) !== mk) continue;
    daily[daysBetween(from, e.txn.date)] += e.spend;
  }
  const out: Cents[] = [];
  let run = 0;
  for (let i = 0; i < Math.min(uptoDay, daily.length); i++) { run += daily[i]; out.push(run); }
  return out;
}

export function categoryName(c: CategoryId): string { return CAT[c]?.name ?? c; }
