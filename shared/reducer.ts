// Every change to the user's data is an Action applied by this pure reducer.
// The browser applies it immediately; the server applies the same action to its copy.
// Actions carry their own ids and timestamps so both sides end up identical.

import type {
  Account, AlertStatus, AppState, CategoryId, Chat, ChatMessage, ExpectedRefund, FriendSplit, ISODate,
  ManualRecurring, Period, Person, RecurringOverride, Repayment, Settings, SplitPart, Txn, Cents, CategoryRule,
} from "./types";
import { emptyState } from "./types";
import { cleanMerchant, merchantKey } from "./merchant";
import { daysBetween, equalShares, hashStr, sum } from "./util";

export interface IncomingTxn {
  externalId: string;
  pendingExternalId?: string;
  accountId: string;
  date: ISODate;
  amount: Cents;
  rawName: string;
  pending: boolean;
  bankCategory?: string;
  source: Txn["source"];
  merchantName?: string;
  about?: string;
  suggestedCategory?: CategoryId;
  repeats?: Period;
}

export type Action =
  | { type: "ingest"; txns: IncomingTxn[]; removedExternalIds?: string[]; now: string }
  | { type: "upsertAccounts"; accounts: Account[] }
  /** Bank-detected regular payments: how often each transaction repeats (null clears it). */
  | { type: "markRepeats"; byExternalId: Record<string, Period | null> }
  | { type: "addAccount"; account: Account }
  | { type: "updateAccount"; id: string; patch: Partial<Account> }
  | { type: "removeAccount"; id: string }
  | { type: "addTxn"; txn: Txn }
  | { type: "updateTxn"; id: string; patch: Partial<Pick<Txn, "note" | "userTransfer" | "userMerchant" | "receiptName">> }
  | { type: "deleteTxn"; id: string }
  | { type: "setCategory"; id: string; category: CategoryId; scope: "one" | "merchant"; ruleId: string; now: string }
  | { type: "deleteRule"; id: string }
  | { type: "setParts"; id: string; parts: SplitPart[] | null }
  | { type: "addPerson"; person: Person }
  | { type: "addSplit"; split: FriendSplit }
  | { type: "deleteSplit"; id: string }
  | { type: "addRepayment"; repayment: Omit<Repayment, "allocations"> }
  | { type: "deleteRepayment"; id: string }
  | { type: "markAllPaid"; date: ISODate; now: string; ids: string[] }
  | { type: "addRefund"; refund: ExpectedRefund }
  | { type: "updateRefund"; id: string; amount?: Cents; closed?: boolean }
  | { type: "deleteRefund"; id: string }
  | { type: "linkRefund"; id: string; txnId: string; amount: Cents }
  | { type: "unlinkRefund"; id: string; txnId: string }
  | { type: "setBudget"; category: CategoryId; amount: Cents | null }
  | { type: "setRecurring"; key: string; override: RecurringOverride | null }
  | { type: "addManualRecurring"; item: ManualRecurring }
  | { type: "deleteManualRecurring"; id: string }
  | { type: "setAlert"; key: string; status: AlertStatus | null }
  | { type: "muteMerchant"; key: string; muted: boolean }
  | { type: "setReviewed"; key: string; value: boolean }
  | { type: "updateSettings"; patch: Partial<Settings> }
  | { type: "newChat"; chat: Chat }
  | { type: "appendChat"; id: string; message: ChatMessage }
  | { type: "deleteChat"; id: string }
  | { type: "recordImport"; record: AppState["imports"][number] }
  | { type: "replaceState"; state: AppState };

/** Actions only the server may originate (bank data). */
export const SERVER_ONLY: Action["type"][] = ["upsertAccounts", "markRepeats"];
/** Every action type a signed-in browser may send. Anything else is rejected by the server. */
export const CLIENT_ACTIONS: ReadonlySet<string> = new Set<Action["type"]>([
  "addAccount", "addManualRecurring", "addPerson", "addRefund", "addRepayment", "addSplit", "addTxn", "appendChat", "deleteChat",
  "deleteManualRecurring", "deleteRefund", "deleteRepayment", "deleteRule", "deleteSplit", "deleteTxn", "ingest", "linkRefund",
  "markAllPaid", "muteMerchant", "newChat", "recordImport", "removeAccount", "replaceState", "setAlert", "setBudget", "setCategory",
  "setParts", "setRecurring", "setReviewed", "unlinkRefund", "updateAccount", "updateRefund", "updateSettings", "updateTxn",
]);
/** Fills in anything a restored backup is missing, and drops fields of the wrong shape. */
export function normalizeState(s: unknown): AppState {
  const base = emptyState();
  if (!s || typeof s !== "object") return base;
  const src = s as Record<string, unknown>;
  const out = { ...base } as Record<string, unknown>;
  for (const k of Object.keys(base) as (keyof AppState)[]) {
    const want = base[k], got = src[k];
    if (got === undefined || got === null) continue;
    if (Array.isArray(want) ? Array.isArray(got) : typeof want === typeof got && !Array.isArray(got)) out[k] = got;
  }
  out.schema = 1;
  out.settings = { ...base.settings, ...(typeof src.settings === "object" && src.settings ? src.settings : {}) };
  return out as unknown as AppState;
}

export function txnIdFor(source: string, externalId: string): string {
  return "t_" + hashStr(source + "|" + externalId).toString(36) + hashStr(externalId + "|" + source).toString(36);
}

/** Re-split an equal friend split when its charge amount changes (e.g. a tip posts). */
function resplit(state: AppState, txn: Txn): AppState {
  const splits = state.splits.map((s) => {
    if (s.txnId !== txn.id) return s;
    const total = Math.abs(txn.amount);
    if (s.mode === "equal") {
      const parts = equalShares(total, s.shares.length + 1); // index 0 = me, absorbs odd cents
      return { ...s, total, shares: s.shares.map((sh, i) => ({ ...sh, amount: parts[i + 1] })) };
    }
    return { ...s, total }; // custom: friends owe what was agreed; my share absorbs the change
  });
  return { ...state, splits };
}

function ingest(state: AppState, a: Extract<Action, { type: "ingest" }>): AppState {
  const txns = state.txns.slice();
  const byExt = new Map<string, number>();
  txns.forEach((t, i) => t.externalId && byExt.set(t.accountId + "|" + t.externalId, i));
  const changedForSplit: Txn[] = [];

  for (const inc of a.txns) {
    const k = inc.accountId + "|" + inc.externalId;
    const bank: Partial<Txn> & Pick<Txn, "date" | "amount" | "rawName" | "pending"> = { date: inc.date, amount: inc.amount, rawName: inc.rawName, pending: inc.pending, bankCategory: inc.bankCategory };
    if (inc.merchantName) bank.merchantName = inc.merchantName;
    if (inc.about) bank.about = inc.about;
    if (inc.suggestedCategory) bank.suggestedCategory = inc.suggestedCategory;
    if (inc.repeats) bank.repeats = inc.repeats;
    const existing = byExt.get(k);
    if (existing !== undefined) {
      // Re-sync / re-import of something we already have: update bank fields, keep user edits.
      const old = txns[existing];
      if (old.amount !== inc.amount || old.date !== inc.date || old.pending !== inc.pending || old.rawName !== inc.rawName || old.bankCategory !== inc.bankCategory || (inc.about && old.about !== inc.about) || (inc.merchantName && old.merchantName !== inc.merchantName)) {
        txns[existing] = { ...old, ...bank };
        if (old.amount !== inc.amount) changedForSplit.push(txns[existing]);
      }
      continue;
    }
    if (!inc.pending) {
      // Posted: does it replace a pending one?
      let idx = -1;
      if (inc.pendingExternalId) idx = byExt.get(inc.accountId + "|" + inc.pendingExternalId) ?? -1;
      if (idx < 0 && inc.source !== "csv" && inc.source !== "statement") {
        const key = merchantKey(inc.merchantName ?? cleanMerchant(inc.rawName));
        let best = -1, bestScore = Infinity;
        txns.forEach((t, i) => {
          if (!t.pending || t.removed || t.accountId !== inc.accountId) return;
          if (Math.sign(t.amount) !== Math.sign(inc.amount)) return;
          if (merchantKey(t.merchantName ?? cleanMerchant(t.rawName)) !== key) return;
          const d = daysBetween(t.date, inc.date);
          if (d < -1 || d > 10) return;
          const ratio = Math.abs(inc.amount) / Math.max(1, Math.abs(t.amount));
          if (ratio < 0.75 || ratio > 1.4) return;
          const score = Math.abs(1 - ratio) * 10 + Math.abs(d);
          if (score < bestScore) { bestScore = score; best = i; }
        });
        idx = best;
      }
      if (idx >= 0 && txns[idx].pending) {
        const old = txns[idx];
        if (old.externalId) byExt.delete(old.accountId + "|" + old.externalId);
        txns[idx] = { ...old, ...bank, externalId: inc.externalId, postedFrom: { amount: old.amount, date: old.date }, removed: false };
        byExt.set(k, idx);
        if (old.amount !== inc.amount) changedForSplit.push(txns[idx]);
        continue;
      }
    }
    const t: Txn = { id: txnIdFor(inc.source, inc.accountId + "|" + inc.externalId), accountId: inc.accountId, externalId: inc.externalId, pendingExternalId: inc.pendingExternalId, source: inc.source, createdAt: a.now, ...bank };
    byExt.set(k, txns.length);
    txns.push(t);
  }
  for (const ext of a.removedExternalIds ?? []) {
    // A pending charge the bank dropped (cancelled hold). Posted ones we already merged keep a new id.
    const i = txns.findIndex((t) => t.externalId === ext);
    if (i >= 0 && txns[i].pending) txns[i] = { ...txns[i], removed: true };
  }
  let next: AppState = { ...state, txns };
  for (const t of changedForSplit) next = resplit(next, t);
  return next;
}

/** Outstanding amount per split for one person (oldest first), given existing repayments. */
export function outstandingFor(state: AppState, personId: string, excludeRepaymentId?: string): { splitId: string; owed: Cents }[] {
  const paid = new Map<string, Cents>();
  for (const r of state.repayments) {
    if (r.personId !== personId || r.id === excludeRepaymentId) continue;
    for (const al of r.allocations) paid.set(al.splitId, (paid.get(al.splitId) ?? 0) + al.amount);
  }
  return state.splits
    .filter((s) => s.shares.some((sh) => sh.personId === personId))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt < b.createdAt ? -1 : 1))
    .map((s) => ({ splitId: s.id, owed: Math.max(0, s.shares.filter((sh) => sh.personId === personId).reduce((x, sh) => x + sh.amount, 0) - (paid.get(s.id) ?? 0)) }))
    .filter((x) => x.owed > 0);
}

function allocateRepayment(state: AppState, r: Omit<Repayment, "allocations">): Repayment {
  let left = r.amount;
  const allocations: Repayment["allocations"] = [];
  for (const o of outstandingFor(state, r.personId)) {
    if (left <= 0) break;
    const amt = Math.min(left, o.owed);
    allocations.push({ splitId: o.splitId, amount: amt });
    left -= amt;
  }
  return { ...r, amount: sum(allocations.map((x) => x.amount)), allocations };
}

export function reduce(state: AppState, a: Action): AppState {
  switch (a.type) {
    case "ingest": return ingest(state, a);
    case "markRepeats": {
      let changed = false;
      const txns = state.txns.map((t) => {
        if (!t.externalId || !(t.externalId in a.byExternalId)) return t;
        const r = a.byExternalId[t.externalId] ?? undefined;
        if (t.repeats === r) return t;
        changed = true;
        const n = { ...t };
        if (r) n.repeats = r; else delete n.repeats;
        return n;
      });
      return changed ? { ...state, txns } : state;
    }
    case "upsertAccounts": {
      const accounts = state.accounts.slice();
      for (const acc of a.accounts) {
        const i = accounts.findIndex((x) => x.id === acc.id);
        if (i < 0) accounts.push(acc);
        else {
          const old = accounts[i];
          // keep user choices: spendable, name override, manual statement figures, planned payment
          const statement = { ...(old.statement ?? {}) };
          for (const [k, v] of Object.entries(acc.statement ?? {})) {
            const cur = (statement as Record<string, { source: string } | undefined>)[k];
            if (!cur || cur.source === "bank") (statement as Record<string, unknown>)[k] = v;
          }
          accounts[i] = { ...old, ...acc, spendable: old.spendable, name: old.name, plannedPayment: old.plannedPayment, statement };
        }
      }
      return { ...state, accounts };
    }
    case "addAccount": return state.accounts.some((x) => x.id === a.account.id) ? state : { ...state, accounts: [...state.accounts, sanitizeAccount(a.account)] };
    case "updateAccount": return { ...state, accounts: state.accounts.map((x) => (x.id === a.id ? sanitizeAccount({ ...x, ...a.patch }) : x)) };
    case "removeAccount": {
      const gone = new Set(state.txns.filter((t) => t.accountId === a.id).map((t) => t.id));
      return {
        ...state,
        accounts: state.accounts.filter((x) => x.id !== a.id),
        txns: state.txns.filter((t) => !gone.has(t.id)),
        splits: state.splits.map((s) => (s.txnId && gone.has(s.txnId) ? { ...s, txnId: undefined } : s)),
        repayments: state.repayments.map((r) => (r.txnId && gone.has(r.txnId) ? { ...r, txnId: undefined } : r)),
        refunds: state.refunds.filter((r) => !gone.has(r.txnId)).map((r) => ({ ...r, received: r.received.filter((x) => !gone.has(x.txnId)) })),
      };
    }
    case "addTxn": return state.txns.some((t) => t.id === a.txn.id) ? state : { ...state, txns: [...state.txns, a.txn] };
    case "updateTxn": return { ...state, txns: state.txns.map((t) => (t.id === a.id ? { ...t, ...a.patch } : t)) };
    case "deleteTxn": {
      const t = state.txns.find((x) => x.id === a.id);
      if (!t || t.source !== "manual") return state;
      return { ...state, txns: state.txns.filter((x) => x.id !== a.id), splits: state.splits.filter((s) => s.txnId !== a.id), refunds: state.refunds.filter((r) => r.txnId !== a.id) };
    }
    case "setCategory": {
      const t = state.txns.find((x) => x.id === a.id);
      if (!t) return state;
      let next: AppState = { ...state, txns: state.txns.map((x) => (x.id === a.id ? { ...x, userCategory: a.category } : x)) };
      if (a.scope === "merchant") {
        const merchant = t.userMerchant ?? t.merchantName ?? cleanMerchant(t.rawName);
        const key = merchantKey(merchant);
        const rule: CategoryRule = { id: a.ruleId, merchantKey: key, merchant, category: a.category, createdAt: a.now };
        next = { ...next, rules: [...next.rules.filter((r) => r.merchantKey !== key), rule] };
      }
      return next;
    }
    case "deleteRule": return { ...state, rules: state.rules.filter((r) => r.id !== a.id) };
    case "setParts": {
      const t = state.txns.find((x) => x.id === a.id);
      if (!t) return state;
      if (a.parts && sum(a.parts.map((p) => p.amount)) !== Math.abs(t.amount)) return state; // must add up exactly
      return { ...state, txns: state.txns.map((x) => (x.id === a.id ? { ...x, parts: a.parts ?? undefined } : x)) };
    }
    case "addPerson": return state.people.some((p) => p.id === a.person.id) ? state : { ...state, people: [...state.people, a.person] };
    case "addSplit": {
      if (a.split.shares.some((s) => s.amount < 0) || sum(a.split.shares.map((s) => s.amount)) > a.split.total) return state;
      return { ...state, splits: [...state.splits.filter((s) => s.id !== a.split.id && (!a.split.txnId || s.txnId !== a.split.txnId)), a.split] };
    }
    case "deleteSplit": return {
      ...state, splits: state.splits.filter((s) => s.id !== a.id),
      repayments: state.repayments.map((r) => ({ ...r, allocations: r.allocations.filter((x) => x.splitId !== a.id) })).map((r) => ({ ...r, amount: sum(r.allocations.map((x) => x.amount)) })).filter((r) => r.amount > 0),
    };
    case "addRepayment": {
      const r = allocateRepayment(state, a.repayment);
      return r.amount > 0 ? { ...state, repayments: [...state.repayments, r] } : state;
    }
    case "deleteRepayment": return { ...state, repayments: state.repayments.filter((r) => r.id !== a.id) };
    case "markAllPaid": {
      let next = state;
      const people = [...new Set(state.splits.flatMap((s) => s.shares.map((x) => x.personId)))];
      people.forEach((pid, i) => {
        const owed = sum(outstandingFor(next, pid).map((o) => o.owed));
        if (owed > 0 && a.ids[i]) next = reduce(next, { type: "addRepayment", repayment: { id: a.ids[i], personId: pid, amount: owed, date: a.date, createdAt: a.now } });
      });
      return next;
    }
    case "addRefund": return { ...state, refunds: [...state.refunds.filter((r) => r.txnId !== a.refund.txnId), a.refund] };
    case "updateRefund": return { ...state, refunds: state.refunds.map((r) => (r.id === a.id ? { ...r, amount: a.amount ?? r.amount, closed: a.closed ?? r.closed } : r)) };
    case "deleteRefund": return { ...state, refunds: state.refunds.filter((r) => r.id !== a.id) };
    case "linkRefund": {
      const t = state.txns.find((x) => x.id === a.txnId);
      if (!t || t.amount <= 0) return state;
      const usedElsewhere = sum(state.refunds.flatMap((r) => r.received.filter((x) => x.txnId === a.txnId && r.id !== a.id).map((x) => x.amount)));
      const amt = Math.min(a.amount, t.amount - usedElsewhere);
      if (amt <= 0) return state;
      return { ...state, refunds: state.refunds.map((r) => (r.id === a.id ? { ...r, received: [...r.received.filter((x) => x.txnId !== a.txnId), { txnId: a.txnId, amount: amt }] } : r)) };
    }
    case "unlinkRefund": return { ...state, refunds: state.refunds.map((r) => (r.id === a.id ? { ...r, received: r.received.filter((x) => x.txnId !== a.txnId) } : r)) };
    case "setBudget": {
      const budgets = { ...state.budgets };
      if (a.amount === null || a.amount <= 0) delete budgets[a.category]; else budgets[a.category] = a.amount;
      return { ...state, budgets };
    }
    case "setRecurring": {
      const recurring = { ...state.recurring };
      if (a.override === null) delete recurring[a.key]; else recurring[a.key] = { ...recurring[a.key], ...a.override };
      return { ...state, recurring };
    }
    case "addManualRecurring": return { ...state, manualRecurring: [...state.manualRecurring.filter((m) => m.id !== a.item.id), a.item] };
    case "deleteManualRecurring": return { ...state, manualRecurring: state.manualRecurring.filter((m) => m.id !== a.id) };
    case "setAlert": {
      const alertStates = { ...state.alertStates };
      if (a.status === null) delete alertStates[a.key]; else alertStates[a.key] = a.status;
      return { ...state, alertStates };
    }
    case "muteMerchant": return { ...state, mutedMerchants: a.muted ? [...new Set([...state.mutedMerchants, a.key])] : state.mutedMerchants.filter((k) => k !== a.key) };
    case "setReviewed": {
      const reviewed = { ...state.reviewed };
      if (a.value) reviewed[a.key] = true; else delete reviewed[a.key];
      return { ...state, reviewed };
    }
    case "updateSettings": return { ...state, settings: { ...state.settings, ...a.patch, lock: { ...state.settings.lock, ...(a.patch.lock ?? {}) } } };
    case "newChat": return { ...state, chats: [a.chat, ...state.chats.filter((c) => c.id !== a.chat.id)].slice(0, 50) };
    case "appendChat": return { ...state, chats: state.chats.map((c) => (c.id === a.id ? { ...c, messages: [...c.messages, a.message].slice(-60) } : c)) };
    case "deleteChat": return { ...state, chats: state.chats.filter((c) => c.id !== a.id) };
    case "recordImport": return { ...state, imports: [a.record, ...state.imports].slice(0, 50) };
    case "replaceState": return normalizeState(a.state);
  }
}

/** Enforce: credit cards, loans and investments never count as spendable. */
export function sanitizeAccount(a: Account): Account {
  if (a.type === "credit" || a.type === "loan" || a.type === "investment") return { ...a, spendable: false };
  return a;
}
export function defaultSpendable(type: Account["type"]): boolean { return type === "checking" || type === "cash"; }
