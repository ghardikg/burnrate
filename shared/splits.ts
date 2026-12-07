import type { AppState, Cents, ISODate } from "./types";
import type { Entry } from "./engine";
import { outstandingFor } from "./reducer";
import { addDays, sum } from "./util";

export interface PersonBalance { personId: string; name: string; owed: Cents; items: { splitId: string; description: string; date: ISODate; owed: Cents; share: Cents }[] }

export function friendBalances(state: AppState): { total: Cents; people: PersonBalance[] } {
  const people = state.people.map((p) => {
    const out = outstandingFor(state, p.id);
    const items = out.map((o) => {
      const s = state.splits.find((x) => x.id === o.splitId)!;
      return { splitId: o.splitId, description: s.description, date: s.date, owed: o.owed, share: sum(s.shares.filter((x) => x.personId === p.id).map((x) => x.amount)) };
    });
    return { personId: p.id, name: p.name, owed: sum(out.map((o) => o.owed)), items };
  });
  return { total: sum(people.map((p) => p.owed)), people: people.sort((a, b) => b.owed - a.owed) };
}

export interface RepaySuggestion { txnId: string; personId: string; name: string; amount: Cents; date: ISODate; merchant: string }
/** Incoming P2P deposits that look like a friend paying me back. */
export function repaymentSuggestions(state: AppState, entries: Entry[], today: ISODate): RepaySuggestion[] {
  const fb = friendBalances(state);
  const linked = new Set(state.repayments.map((r) => r.txnId).filter(Boolean));
  const dismissed = state.reviewed;
  const out: RepaySuggestion[] = [];
  for (const e of entries) {
    if (e.txn.amount <= 0 || e.kind === "transfer" || linked.has(e.txn.id) || e.txn.date < addDays(today, -60) || dismissed["repay:" + e.txn.id]) continue;
    if (!/VENMO|ZELLE|CASH ?APP|PAYPAL|SQUARE CASH/i.test(e.txn.rawName)) continue;
    const raw = e.txn.rawName.toLowerCase();
    let match = fb.people.find((p) => p.owed > 0 && raw.includes(p.name.toLowerCase().split(" ")[0]));
    if (!match) match = fb.people.find((p) => p.owed > 0 && p.items.some((i) => i.owed === e.txn.amount));
    if (match) out.push({ txnId: e.txn.id, personId: match.personId, name: match.name, amount: Math.min(e.txn.amount, match.owed), date: e.txn.date, merchant: e.merchant });
  }
  return out;
}

export function reminderText(p: PersonBalance): string {
  const what = p.items.map((i) => i.description).slice(0, 3).join(", ");
  return `Hey ${p.name.split(" ")[0]}! You owe me $${(p.owed / 100).toFixed(2)} for ${what}${p.items.length > 3 ? " and more" : ""}. Thanks!`;
}
