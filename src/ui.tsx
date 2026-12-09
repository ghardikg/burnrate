import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowLeftRight, ArrowUpRight, Banknote, BellOff, Bus, CalendarRange, Camera, Check, ChevronLeft, ChevronRight, Circle, CircleCheck, CircleDashed, CirclePlus, Clock3, CloudOff, Copy, CreditCard, Download, Eye, EyeOff, FileSpreadsheet, Fingerprint, Gift, GraduationCap, HeartHandshake, HeartPulse, History, House, Inbox, Info, KeyRound, Landmark, Layers, Link2Off, ListOrdered, LogOut, MessageCircleHeart, MessageCircleQuestion, PartyPopper, Pencil, Percent, Plane, Plus, RefreshCw, Repeat, Search, SearchX, Send, SendHorizontal, Share2, ShieldCheck, ShoppingBag, ShoppingBasket, Shuffle, Sparkles, SquarePen, Ticket, Trash2, TrendingDown, TrendingUp, TriangleAlert, Undo2, Upload, UserRound, Users, Utensils, Wallet, Zap, FileText, Sun, Moon, MonitorSmartphone, X, type LucideIcon } from "lucide-react";
const L = { ArrowLeft, ArrowLeftRight, ArrowUpRight, Banknote, BellOff, Bus, CalendarRange, Camera, Check, ChevronLeft, ChevronRight, Circle, CircleCheck, CircleDashed, CirclePlus, Clock3, CloudOff, Copy, CreditCard, Download, Eye, EyeOff, FileSpreadsheet, Fingerprint, Gift, GraduationCap, HeartHandshake, HeartPulse, History, House, Inbox, Info, KeyRound, Landmark, Layers, Link2Off, ListOrdered, LogOut, MessageCircleHeart, MessageCircleQuestion, PartyPopper, Pencil, Percent, Plane, Plus, RefreshCw, Repeat, Search, SearchX, Send, SendHorizontal, Share2, ShieldCheck, ShoppingBag, ShoppingBasket, Shuffle, Sparkles, SquarePen, Ticket, Trash2, TrendingDown, TrendingUp, TriangleAlert, Undo2, Upload, UserRound, Users, Utensils, Wallet, Zap, X };
import { CAT, CATEGORIES } from "../shared/categories";
import type { CategoryId, Cents } from "../shared/types";
import type { Entry } from "../shared/engine";
import { fmtMoney, parseMoney } from "../shared/util";

export const Icons = { MonitorSmartphone, Moon, Sun, FileText, ArrowLeft, ArrowUpRight, Banknote, BellOff, CalendarRange, Camera, Check, ChevronLeft, ChevronRight, Circle, CircleCheck, CirclePlus, Clock3, CloudOff, Copy, CreditCard, Download, Eye, EyeOff, FileSpreadsheet, Fingerprint, HeartHandshake, History, House, Inbox, Info, KeyRound, Landmark, Layers, Link2Off, ListOrdered, LogOut, MessageCircleHeart, MessageCircleQuestion, PartyPopper, Pencil, Plus, RefreshCw, Search, SearchX, Send, SendHorizontal, Share2, ShieldCheck, Shuffle, Sparkles, SquarePen, Trash2, TrendingDown, TrendingUp, TriangleAlert, Undo2, Upload, UserRound, Users, Wallet, X };

const CAT_ICONS: Record<string, LucideIcon> = {
  Wallet: L.Wallet, ShoppingBasket: L.ShoppingBasket, Utensils: L.Utensils, Bus: L.Bus, ShoppingBag: L.ShoppingBag, Ticket: L.Ticket,
  Zap: L.Zap, Home: L.House, HeartPulse: L.HeartPulse, Plane: L.Plane, Repeat: L.Repeat, Sparkles: L.Sparkles, GraduationCap: L.GraduationCap,
  Gift: L.Gift, Percent: L.Percent, ArrowLeftRight: L.ArrowLeftRight, CircleDashed: L.CircleDashed,
};

export function CatIcon({ id, size = 40 }: { id: CategoryId; size?: number }) {
  const c = CAT[id] ?? CAT.other;
  const I = CAT_ICONS[c.icon] ?? L.CircleDashed;
  return (
    <span className="cat-icon" style={{ width: size, height: size, background: c.color + "22", color: c.color }} aria-hidden>
      <I size={size * 0.5} strokeWidth={2.4} />
    </span>
  );
}

export function Logo({ to = "/" }: { to?: string }) {
  return (
    <Link to={to} className="logo" aria-label="BurnRate home">
      <span className="logo-flame"><Flame /></span>burnrate
    </Link>
  );
}
export function Flame({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M12.6 2.2c.4 2.6-.6 4.4-2 5.9-1.5 1.6-3.6 3.2-3.6 6.4 0 3.4 2.6 6.3 6 6.3s5.9-2.6 5.9-6c0-2.4-1.1-4.1-2.2-5.4-.2 1.4-.9 2.5-2 2.9.6-3.2-.3-7.4-2.1-10.1z" />
      <path d="M12.4 21c-1.7 0-3-1.3-3-3 0-1.9 1.4-2.8 2.4-4 .2 1 .9 1.7 1.8 1.9.1-.9.4-1.6 1-2.2.6 1 1 2 1 3.1-.1 2.4-1.6 4.2-3.2 4.2z" fill="rgba(255,255,255,.55)" />
    </svg>
  );
}

export function Money({ c, sign, cents = true, className }: { c: Cents; sign?: boolean; cents?: boolean; className?: string }) {
  return <span className={"num " + (className ?? "")}>{fmtMoney(c, { sign, cents })}</span>;
}

export function Sheet({ title, onClose, children, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    (ref.current?.querySelector<HTMLElement>("input,select,textarea") ?? ref.current?.querySelector<HTMLElement>("button:not(.sheet-x)"))?.focus();
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; prev?.focus?.(); };
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={"sheet" + (wide ? " wide" : "")} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} ref={ref}>
        <div className="row between" style={{ marginBottom: 16 }}>
          <h2>{title}</h2>
          <button className="icon-btn sheet-x" onClick={onClose} aria-label="Close"><L.X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className="toggle" disabled={disabled} onClick={() => onChange(!on)} />;
}

export function Seg<T extends string>({ value, options, onChange, label }: { value: T; options: { v: T; label: ReactNode }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => <button key={o.v} role="radio" aria-checked={value === o.v} className={value === o.v ? "on" : ""} onClick={() => onChange(o.v)}>{o.label}</button>)}
    </div>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: { v: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {options.map((o) => <button key={o.v} role="tab" aria-selected={value === o.v} className={value === o.v ? "on" : ""} onClick={() => onChange(o.v)}>{o.label}</button>)}
    </div>
  );
}

export function MoneyInput({ value, onChange, placeholder = "0.00", id, autoFocus }: { value: string; onChange: (v: string) => void; placeholder?: string; id?: string; autoFocus?: boolean }) {
  return (
    <div className="money-input">
      <input id={id} className="input num" inputMode="decimal" value={value} placeholder={placeholder} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value.replace(/[^0-9.,]/g, ""))} />
    </div>
  );
}
export const toCents = (s: string): Cents | null => { const v = parseMoney(s); return v === null || v < 0 ? null : v; };
export const centsToInput = (c?: Cents) => (c === undefined ? "" : (c / 100).toFixed(2));

export function CategorySelect({ value, onChange, id, includeIncome = true }: { value: CategoryId; onChange: (c: CategoryId) => void; id?: string; includeIncome?: boolean }) {
  return (
    <select id={id} className="input" value={value} onChange={(e) => onChange(e.target.value as CategoryId)}>
      {CATEGORIES.filter((c) => includeIncome || (c.id !== "income" && c.id !== "transfers")).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  );
}

export function Progress({ value, max, label }: { value: number; max: number; label?: string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const cls = value > max ? "over" : pct >= 85 ? "near" : "";
  return <div className={"bar " + cls} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={label}><i style={{ width: pct + "%" }} /></div>;
}

export function kindLabel(e: Entry): string | null {
  if (e.kind === "transfer") return e.account.type === "credit" && e.txn.amount > 0 ? "Card payment" : "Transfer";
  if (e.kind === "repayment") return "Paid back";
  if (e.kind === "refund") return "Refund";
  if (e.kind === "mixed") return "Paid back + more";
  return null;
}

export function TxnRow({ e, to }: { e: Entry; to?: string }) {
  const k = kindLabel(e);
  const isIn = e.txn.amount > 0;
  return (
    <Link to={to ?? `/activity/${e.txn.id}`} className="list-item">
      <CatIcon id={e.category} />
      <div className="grow">
        <div className="bold ellipsis">{e.merchant}</div>
        <div className="small muted row wrap" style={{ gap: 6 }}>
          <span className="ellipsis">{e.txn.about ? `${e.txn.about} · ` : ""}{e.account.name}{e.account.mask ? ` ··${e.account.mask}` : ""}</span>
          {e.txn.pending && <span className="badge warn">Pending</span>}
          {k && <span className="badge">{k}</span>}
          {e.splitId && <span className="badge terra">Split</span>}
          {e.txn.parts && <span className="badge">Itemized</span>}
        </div>
      </div>
      <div className="amt">
        <div className={isIn ? "pos" : ""}>{fmtMoney(Math.abs(e.txn.amount) * (isIn ? 1 : -1), { sign: isIn })}</div>
        {e.othersShare > 0 && <div className="tiny muted">yours {fmtMoney(e.spend)}</div>}
      </div>
    </Link>
  );
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return <div className="empty">{icon}<h3>{title}</h3>{children}</div>;
}

export function useCopy(): [boolean, (t: string) => Promise<void>] {
  const [done, setDone] = useState(false);
  return [done, async (t: string) => { try { await navigator.clipboard.writeText(t); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* ignore */ } }];
}

export function Field({ label, children, htmlFor, hint }: { label: string; children: ReactNode; htmlFor?: string; hint?: ReactNode }) {
  return <label className="field" htmlFor={htmlFor}><span>{label}</span>{children}{hint && <small className="muted small">{hint}</small>}</label>;
}

export function SourceTag({ source }: { source?: "bank" | "manual" | "computed" }) {
  if (!source) return null;
  return <span className="badge">{source === "bank" ? "From bank" : source === "manual" ? "You entered" : "Calculated"}</span>;
}

export function Spinner() { return <div className="spinner" role="status" aria-label="Loading" />; }
