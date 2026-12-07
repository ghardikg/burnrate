// What a "safe to spend" estimate is based on, shown beside the number: the time horizon, the
// bills included, when balances were last synced, and anything missing or out of date.
// Used by the Home and Plan pages and by the coach, so all three say the same thing.

import type { AppState, Cents, ISODate } from "./types";
import type { Model } from "./model";
import { isDebt } from "./engine";
import { daysBetween } from "./util";

export interface Connection { id: string; institution: string | null; status: string; last_sync: number | null }

export interface EstimateBasis {
  /** False when no spending account is counted: there's no balance to start from, so no estimate. */
  hasBalance: boolean;
  horizonEnd: ISODate;
  horizonReason: "payday" | "30 days";
  bills: { name: string; date: ISODate; amount: Cents }[];
  billsTotal: Cents;
  buffer: Cents;
  /** Latest successful bank sync among the counted accounts (ISO time), if any are bank-synced. */
  lastSync?: string;
  /** Plain-language problems with the inputs, worst first. */
  issues: string[];
}

const STALE_SYNC_HOURS = 48;
const STALE_MANUAL_DAYS = 14;

export function estimateBasis(state: AppState, m: Model, now: Date, connections?: Connection[]): EstimateBasis {
  const s = m.safe;
  const counted = state.accounts.filter((a) => !a.closed && a.spendable && !isDebt(a) && a.type !== "investment");
  const issues: string[] = [];
  let lastSync: string | undefined;
  if (!counted.length) issues.push("No checking, savings or cash account is counted toward Safe to spend, so there's no balance to start from.");
  for (const a of counted) {
    if (a.source === "plaid") {
      const conn = connections?.find((c) => c.id === a.itemId);
      const asOf = a.balanceAsOf ? new Date(a.balanceAsOf) : undefined;
      if (asOf && (!lastSync || asOf.toISOString() > lastSync)) lastSync = asOf.toISOString();
      const when = asOf ? asOf.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "an unknown time";
      if (conn && conn.status === "login_required") issues.push(`${a.name}: the bank needs you to log in again. Using the balance from ${when}.`);
      else if (conn && conn.status === "revoked_by_user") issues.push(`${a.name}: access was turned off at the bank. Using the balance from ${when}.`);
      else if (conn && conn.status === "error") issues.push(`${a.name}: the last sync failed. Using the balance from ${when}.`);
      else if (!asOf || (now.getTime() - asOf.getTime()) / 3600000 > STALE_SYNC_HOURS) issues.push(`${a.name}: balance last updated ${when}.`);
    } else if (a.balanceMode === "computed") {
      const last = state.txns.filter((t) => t.accountId === a.id && !t.removed).reduce<string | undefined>((x, t) => (!x || t.date > x ? t.date : x), undefined);
      const today = m.today;
      if (!last) issues.push(`${a.name}: no transactions yet, so its balance is only the starting amount you entered.`);
      else if (daysBetween(last, today) > STALE_MANUAL_DAYS) issues.push(`${a.name}: the newest transaction is from ${last}. Import a newer statement or add recent spending.`);
    } else if (a.source === "manual") {
      issues.push(`${a.name}: balance was entered by hand and isn't updated automatically.`);
    }
  }
  if (!s.payday) issues.push("No upcoming paycheck was found, so this looks 30 days ahead.");
  return {
    hasBalance: counted.length > 0,
    horizonEnd: s.horizonEnd,
    horizonReason: s.payday ? "payday" : "30 days",
    bills: s.bills.map((b) => ({ name: b.name, date: b.date, amount: b.amount })),
    billsTotal: s.billsTotal,
    buffer: s.buffer,
    lastSync,
    issues,
  };
}
