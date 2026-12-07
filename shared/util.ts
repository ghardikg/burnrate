import type { Cents, ISODate } from "./types";

// ---------- dates (calendar days, timezone-free) ----------
const DAY = 86400000;
export function toDate(d: ISODate): Date { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd)); }
export function fromDate(d: Date): ISODate { return d.toISOString().slice(0, 10); }
export function addDays(d: ISODate, n: number): ISODate { return fromDate(new Date(toDate(d).getTime() + n * DAY)); }
export function daysBetween(a: ISODate, b: ISODate): number { return Math.round((toDate(b).getTime() - toDate(a).getTime()) / DAY); }
export function todayLocal(now = new Date()): ISODate {
  const y = now.getFullYear(), m = now.getMonth() + 1, d = now.getDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
export function monthKey(d: ISODate): string { return d.slice(0, 7); }
export function monthStart(d: ISODate): ISODate { return d.slice(0, 7) + "-01"; }
export function daysInMonth(mk: string): number { const [y, m] = mk.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
export function addMonths(d: ISODate, n: number, keepDay?: number): ISODate {
  const [y, m, dd] = d.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12), nm = (total % 12) + 1;
  const mk = `${ny}-${String(nm).padStart(2, "0")}`;
  const day = Math.min(keepDay ?? dd, daysInMonth(mk));
  return `${mk}-${String(day).padStart(2, "0")}`;
}
export function prevMonthKey(mk: string): string { return addMonths(mk + "-01", -1).slice(0, 7); }
export function weekday(d: ISODate): number { return toDate(d).getUTCDay(); }
export function monthName(mk: string, short = false): string {
  const [y, m] = mk.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: short ? "short" : "long", timeZone: "UTC" });
}
export function fmtDate(d: ISODate, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }): string {
  return toDate(d).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
}
export function relDay(d: ISODate, today: ISODate): string {
  const n = daysBetween(today, d);
  if (n === 0) return "Today";
  if (n === -1) return "Yesterday";
  if (n === 1) return "Tomorrow";
  if (n > 1 && n < 7) return fmtDate(d, { weekday: "long" });
  return fmtDate(d, { weekday: "short", month: "short", day: "numeric" });
}

// ---------- money ----------
export function fmtMoney(c: Cents, opts: { sign?: boolean; cents?: boolean } = {}): string {
  const neg = c < 0;
  const abs = Math.abs(c);
  const showCents = opts.cents ?? true;
  const s = (showCents ? abs / 100 : Math.round(abs / 100)).toLocaleString("en-US", {
    minimumFractionDigits: showCents ? 2 : 0, maximumFractionDigits: showCents ? 2 : 0,
  });
  if (neg) return `−$${s}`;
  return (opts.sign ? "+" : "") + `$${s}`;
}
export function parseMoney(s: string): Cents | null {
  const t = s.replace(/[$,\s]/g, "").replace(/^\((.*)\)$/, "-$1").replace(/−/g, "-");
  if (!/^-?\d*(\.\d{0,2})?$/.test(t) || t === "" || t === "-" || t === ".") return null;
  return Math.round(parseFloat(t) * 100);
}
/** Split `total` into parts proportional to `weights`, summing exactly to total. */
export function allocate(total: Cents, weights: number[]): Cents[] {
  const sumW = weights.reduce((a, b) => a + b, 0);
  if (sumW === 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const raw = weights.map((w) => (total * w) / sumW);
  const out = raw.map((r) => Math.trunc(r));
  let rem = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, f: Math.abs(r - Math.trunc(r)) })).sort((a, b) => b.f - a.f || a.i - b.i);
  const step = Math.sign(rem);
  for (let k = 0; rem !== 0; k = (k + 1) % order.length) { out[order[k].i] += step; rem -= step; }
  return out;
}
export function equalShares(total: Cents, n: number): Cents[] { return allocate(total, Array(n).fill(1)); }

// ---------- misc ----------
export function uid(prefix = ""): string {
  const r = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return prefix + r.replace(/-/g, "").slice(0, 16);
}
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
export function sum(xs: number[]): number { return xs.reduce((a, b) => a + b, 0); }
export function groupBy<T, K extends string>(xs: T[], f: (x: T) => K): Record<K, T[]> {
  const out = {} as Record<K, T[]>;
  for (const x of xs) (out[f(x)] ||= []).push(x);
  return out;
}
/** Small deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function hashStr(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function plural(n: number, w: string, p = w + "s"): string { return `${n} ${n === 1 ? w : p}`; }
