// Tutorials: a welcome tour the first time someone signs in, then a short tip the first time
// they open each feature. What's been seen is saved in settings (synced to the account);
// with sample data it's kept for the browser tab only.

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  CalendarRange, CreditCard, Flame, Landmark, ListOrdered, MessageCircleHeart, PartyPopper, PieChart, Receipt,
  Settings as Cog, ShieldCheck, Sparkles, Upload, Users, X, type LucideIcon,
} from "lucide-react";
import { useApp } from "../store";
import { AddAccountSheet } from "../pages/Accounts";
import type { Settings } from "../../shared/types";

type Tips = NonNullable<Settings["tips"]>;

// ---------- where "seen" lives ----------
const DEMO_KEY = "br_demo_tips";
const listeners = new Set<() => void>();
let demoCache: Tips | null = null;
const demoTips = (): Tips => (demoCache ??= JSON.parse(sessionStorage.getItem(DEMO_KEY) || "{}"));
const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };

export function useTips() {
  const { mode, state, dispatch } = useApp();
  const demo = mode === "demo";
  const demoValue = useSyncExternalStore(subscribe, demoTips);
  const tips: Tips = demo ? demoValue : state.settings.tips ?? {};
  const save = (next: Tips) => {
    if (demo) { demoCache = next; sessionStorage.setItem(DEMO_KEY, JSON.stringify(next)); listeners.forEach((l) => l()); }
    else dispatch({ type: "updateSettings", patch: { tips: next } });
  };
  return {
    tips,
    active: mode === "user" || demo,
    markSeen: (...ids: string[]) => save({ ...tips, seen: [...new Set([...(tips.seen ?? []), ...ids])] }),
    finishWelcome: (...ids: string[]) => save({ ...tips, welcome: true, seen: [...new Set([...(tips.seen ?? []), ...ids])] }),
    setOff: (off: boolean) => save({ ...tips, off }),
    replayWelcome: () => save({ ...tips, welcome: false }),
    resetTips: () => save({ ...tips, seen: [], off: false }),
  };
}

// ---------- welcome tour ----------
interface Step { icon: LucideIcon; title: string; body: ReactNode }
const WELCOME: Step[] = [
  { icon: Flame, title: "Welcome to BurnRate", body: <>
    <p>BurnRate shows where your money goes, what's coming up, and how much you can safely spend.</p>
    <p className="muted">This quick tour takes about 30 seconds. You can skip it and replay it any time from Settings.</p>
  </> },
  { icon: Landmark, title: "Home: your accounts", body: <>
    <p>Your accounts sit in a row of cards. Use the <b>arrows</b> to move between them. The first card, <b>All accounts</b>, adds them all up.</p>
    <p>Below them: money left until payday, what's coming up, and your latest transactions.</p>
  </> },
  { icon: ListOrdered, title: "Activity & Spending", body: <>
    <p><b>Activity</b> lists every transaction. Tap one to change its category, add a note or split it.</p>
    <p><b>Spending</b> breaks the month down by category and shows your <b>burn rate</b>: what you spend per day on everyday things, leaving out rent, bills and subscriptions.</p>
  </> },
  { icon: CalendarRange, title: "Plan ahead", body: <>
    <p><b>Plan</b> works out what's <b>safe to spend</b> after upcoming bills, shows a calendar of bills and paydays, lets you try a "what if", and helps you pay down credit cards.</p>
  </> },
  { icon: Users, title: "Split & Coach", body: <>
    <p><b>Split</b> keeps track of what friends owe you and what you owe them.</p>
    <p><b>Coach</b> answers questions about your money using your real totals (never individual purchases or account numbers).</p>
  </> },
  { icon: Upload, title: "Bring in your money", body: <>
    <p>Connect a bank to sync automatically, or upload PDF statements or a CSV. BurnRate finds your <b>subscriptions, bills and paychecks</b> and predicts when they'll hit next.</p>
  </> },
];

export function WelcomeTour() {
  const { mode, state } = useApp();
  const { tips, active, finishWelcome } = useTips();
  const [i, setI] = useState(0);
  const [adding, setAdding] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const open = active && !tips.welcome;
  useEffect(() => { if (open) { setI(0); } }, [open]);
  useEffect(() => { if (open) ref.current?.querySelector<HTMLElement>(".tour-next")?.focus(); }, [open, i]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") done();
      if (e.key === "ArrowRight") setI((n) => Math.min(n + 1, WELCOME.length - 1));
      if (e.key === "ArrowLeft") setI((n) => Math.max(n - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  });
  const done = () => finishWelcome("home");
  if (adding) return <AddAccountSheet onClose={() => setAdding(false)} />;
  if (!open) return null;
  const s = WELCOME[i], last = i === WELCOME.length - 1, Icon = s.icon;
  const hasData = state.accounts.length > 0;
  return (
    <div className="overlay tour-overlay">
      <div className="sheet tour" role="dialog" aria-modal="true" aria-labelledby="tour-title" ref={ref}>
        <div className="row between">
          <span className="tiny muted">{i + 1} of {WELCOME.length}</span>
          <button className="icon-btn" onClick={done} aria-label="Skip tour"><X size={18} /></button>
        </div>
        <div className="tour-icon" aria-hidden><Icon size={34} /></div>
        <h2 id="tour-title">{s.title}</h2>
        <div className="tour-body" key={i}>{s.body}</div>
        <div className="tour-dots" aria-hidden>{WELCOME.map((_, n) => <button key={n} className={n === i ? "on" : ""} tabIndex={-1} onClick={() => setI(n)} />)}</div>
        <div className="row between" style={{ gap: 10 }}>
          {i > 0 ? <button className="btn btn-ghost" onClick={() => setI(i - 1)}>Back</button> : <button className="btn btn-ghost" onClick={done}>Skip</button>}
          {!last && <button className="btn btn-primary tour-next" onClick={() => setI(i + 1)}>Next</button>}
          {last && (hasData || mode === "demo"
            ? <button className="btn btn-primary tour-next" onClick={done}><PartyPopper size={18} /> Start exploring</button>
            : <button className="btn btn-primary tour-next" onClick={() => { done(); setAdding(true); }}><Landmark size={18} /> Add my accounts</button>)}
        </div>
      </div>
    </div>
  );
}

// ---------- feature tips ----------
const TIPS: Record<string, { icon: LucideIcon; title: string; points: ReactNode[] }> = {
  spending: { icon: PieChart, title: "Spending", points: [
    "The ring shows this month's spending by category. Tap a category to see its purchases.",
    "The pace line compares this month with last month, day by day.",
    "Set monthly budgets per category to get a heads-up before you go over.",
  ] },
  activity: { icon: ListOrdered, title: "Activity", points: [
    "Every transaction from every account, newest first. Search or filter at the top.",
    "Tap a transaction to fix its category, add a note, or split it with friends.",
    "Subscriptions, price changes and unusual charges are flagged here for you.",
  ] },
  txn: { icon: Receipt, title: "Transaction details", points: [
    "Change the category and BurnRate can remember it for this merchant next time.",
    "Mark money moving between your own accounts as a transfer, so it isn't counted as spending.",
    "Split it to track what friends owe you, or read a receipt photo to split it across categories.",
  ] },
  "plan-overview": { icon: ShieldCheck, title: "Safe to spend", points: [
    "This is what you can spend before your next paycheck after upcoming bills and your safety buffer.",
    "Runway shows how long your cash lasts at your current pace.",
    "Change the buffer in Settings if you want more cushion.",
  ] },
  "plan-calendar": { icon: CalendarRange, title: "Bills & income", points: [
    "Upcoming bills, subscriptions and paydays, with the dates BurnRate expects them.",
    "Dates are predicted from your history and statements. Fix any that are off, or add one by hand.",
  ] },
  "plan-whatif": { icon: Sparkles, title: "What if…", points: [
    "Try a change, like a new subscription or a big purchase, and see how it moves your runway.",
    "Nothing here changes your real data.",
  ] },
  "plan-risk": { icon: ShieldCheck, title: "Shortfall risk", points: [
    "BurnRate runs many possible futures based on how your spending varies.",
    "The band shows the likely range for your spendable cash, and the chance it dips below your safety buffer.",
  ] },
  "plan-budgets": { icon: PieChart, title: "Budgets", points: [
    "Give any category a monthly limit. The bar fills as you spend.",
    "Budgets reset at the start of each month.",
  ] },
  "plan-cards": { icon: CreditCard, title: "Credit cards", points: [
    "Each card's balance, due date, minimum payment and interest rate in one place.",
    "Paying the full statement balance by the due date avoids interest.",
  ] },
  card: { icon: CreditCard, title: "Card payoff", points: [
    "The payoff simulator shows how long the balance takes to clear, and the interest you'll pay, at different monthly payments.",
    "Pick a monthly payment or type your own, and add a one-time extra payment to see what it saves.",
  ] },
  split: { icon: Users, title: "Split", points: [
    "Tap New split, or split any purchase from its details page.",
    "Who owes what is kept up to date. Mark repayments when they pay you back.",
  ] },
  coach: { icon: MessageCircleHeart, title: "Coach", points: [
    "Ask anything about your money: where it goes, how to save, how to pay down a card.",
    "The coach sees your totals only, never individual purchases or account numbers.",
    "It gives general guidance, not investment advice.",
  ] },
  settings: { icon: Cog, title: "Settings", points: [
    "Add or connect accounts, import statements and set the card your home page opens on.",
    "Turn on the lock to hide your numbers after a while away.",
    "Replay the welcome tour or turn these tips off under Tutorials.",
  ] },
  statement: { icon: Upload, title: "Importing statements", points: [
    "Upload one or more PDF statements from your bank or card.",
    "BurnRate reads each transaction, labels what it was, and spots regular payments with their next dates.",
    "Importing the same statement twice won't add anything twice.",
  ] },
};

// Only one tip shows at a time: the most recently opened one (e.g. a sheet over a page).
let tipStack: string[] = [];
const tipListeners = new Set<() => void>();
const tipSub = (fn: () => void) => { tipListeners.add(fn); return () => tipListeners.delete(fn); };
const setStack = (next: string[]) => { tipStack = next; tipListeners.forEach((l) => l()); };

/** Shows a one-time tip about a feature the first time someone opens it. */
export function FeatureTip({ id }: { id: string }) {
  const { locked } = useApp();
  const { tips, active, markSeen, setOff } = useTips();
  const [shown, setShown] = useState(false);
  const show = id in TIPS && active && !locked && !!tips.welcome && !tips.off && !(tips.seen ?? []).includes(id);
  const top = useSyncExternalStore(tipSub, () => tipStack[tipStack.length - 1]);
  useEffect(() => {
    if (!show) return;
    setStack([...tipStack.filter((x) => x !== id), id]);
    return () => setStack(tipStack.filter((x) => x !== id));
  }, [show, id]);
  // A short delay so the page settles first (and quick clicks through pages don't flash tips).
  useEffect(() => {
    setShown(false);
    if (!show) return;
    const t = setTimeout(() => setShown(true), 450);
    return () => clearTimeout(t);
  }, [show, id]);
  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && markSeen(id);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (!show || !shown || top !== id) return null;
  const t = TIPS[id], Icon = t.icon;
  return (
    <aside className="tip" role="dialog" aria-labelledby={`tip-${id}`}>
      <div className="row between" style={{ alignItems: "flex-start" }}>
        <div className="row" style={{ gap: 10 }}>
          <span className="tip-icon" aria-hidden><Icon size={20} /></span>
          <div><div className="tiny muted" style={{ fontWeight: 800, textTransform: "uppercase", letterSpacing: ".06em" }}>New here</div><h3 id={`tip-${id}`}>{t.title}</h3></div>
        </div>
        <button className="icon-btn" onClick={() => markSeen(id)} aria-label="Close tip"><X size={16} /></button>
      </div>
      <ul>{t.points.map((p, n) => <li key={n}>{p}</li>)}</ul>
      <div className="row between">
        <button className="link-btn tiny" onClick={() => { setOff(true); }}>Don't show tips</button>
        <button className="btn btn-primary btn-sm" onClick={() => markSeen(id)} autoFocus>Got it</button>
      </div>
    </aside>
  );
}
