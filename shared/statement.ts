// Reading bank and card statements.
// `parseStatementText` is the no-AI fallback: it works on the text lines of a PDF statement.
// `statementToTxns` turns either reader's result into IncomingTxns with stable ids, so
// importing the same statement twice (or two overlapping statements) adds nothing.

import type { IncomingTxn } from "./reducer";
import type { AccountType, CategoryId, ISODate, Period } from "./types";
import { hashStr, daysBetween } from "./util";
import { guessCategory, TRANSFER_RE } from "./categorize";
import { cleanMerchant, merchantKey } from "./merchant";

export interface StatementLine {
  date: ISODate;
  description: string; // as printed
  merchant?: string; // clean name
  about?: string; // what it was, a few words
  category?: CategoryId;
  amount: number; // cents, signed: negative = money out / new charge
  repeats?: Period | "none";
}

export interface StatementResult {
  institution?: string;
  accountName?: string;
  accountType?: AccountType;
  last4?: string;
  periodStart?: ISODate;
  periodEnd?: ISODate;
  closingBalance?: number; // cents; for cards/loans: amount owed, positive
  minimumPayment?: number;
  dueDate?: ISODate;
  apr?: number;
  lines: StatementLine[];
  method: "ai" | "text";
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, "0");

const DATE = String.raw`(?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{4}-\d{2}-\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)[a-z]*\.? \d{1,2}(?:,? \d{4})?)`;
const MONEY = String.raw`(?:\(?-?\$?\s?-?[\d,]+\.\d{2}\)?(?:\s?(?:CR|DR|-))?)`;

function toISO(s: string, year: number, endMonth?: number): ISODate | null {
  const t = s.trim().replace(/\./g, "");
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  let mo: number, d: number, y: number | undefined;
  m = t.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
  if (m) { mo = +m[1]; d = +m[2]; if (m[3]) y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; }
  else {
    m = t.match(/^([A-Za-z]{3,4})[a-z]* (\d{1,2})(?:,? (\d{4}))?$/);
    if (!m || !MONTHS[m[1].toLowerCase()]) return null;
    mo = MONTHS[m[1].toLowerCase()]; d = +m[2]; if (m[3]) y = +m[3];
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  // A December line on a statement that closes in January belongs to the year before.
  if (y === undefined) y = endMonth && mo > endMonth + 1 ? year - 1 : year;
  return `${y}-${pad(mo)}-${pad(d)}`;
}

function money(s: string): { cents: number; neg: boolean; credit: boolean } | null {
  const t = s.trim();
  const m = t.match(/[\d,]+\.\d{2}/);
  if (!m) return null;
  const cents = Math.round(parseFloat(m[0].replace(/,/g, "")) * 100);
  const neg = /^\(|^-|-\$|\$\s?-|-$/.test(t) || /\)$/.test(t);
  return { cents, neg, credit: /CR$/i.test(t) };
}

const IN_WORDS = /\b(deposit|payroll|direct dep|dir dep|salary|interest (?:paid|earned|payment)|dividend|refund|return|reversal|transfer from|from savings|from checking|zelle from|venmo cashout|cash ?out|credit)\b/i;
const CARD_CREDIT_WORDS = /\b(payment|thank you|credit|refund|return|reversal|adjustment)\b/i;

export function parseStatementText(lines: string[], today: ISODate): StatementResult {
  const all = lines.join("\n");
  const isCard = /credit card|credit limit|minimum payment|payment due date|new balance/i.test(all);
  const res: StatementResult = { lines: [], method: "text", accountType: isCard ? "credit" : /savings/i.test(all) && !/checking/i.test(all) ? "savings" : "checking" };

  // statement period / closing date, for the year of "MM/DD" lines
  let year = +today.slice(0, 4), endMonth: number | undefined;
  const period = all.match(new RegExp(String.raw`(${DATE}\s*(?:,\s*\d{4})?)\s*(?:-|–|through|to)\s*(${DATE}(?:,?\s*\d{4})?)`, "i"));
  const closing = all.match(new RegExp(String.raw`(?:closing date|statement date|statement closing date|period ending|ending)[:\s]*(${DATE})`, "i"));
  const yearMatch = all.match(/\b(20\d{2})\b/);
  if (yearMatch) year = +yearMatch[1];
  const endStr = closing?.[1] ?? period?.[2];
  if (endStr) {
    const iso = toISO(endStr, year);
    if (iso) { res.periodEnd = iso; year = +iso.slice(0, 4); endMonth = +iso.slice(5, 7); }
  }
  if (period) { const s = toISO(period[1], year, endMonth); if (s) res.periodStart = s; }

  const grab = (re: RegExp) => { const m = all.match(re); return m ? money(m[1])?.cents : undefined; };
  res.closingBalance = grab(/(?:new balance|closing balance|ending balance|balance on [^\n]{3,20}?)[:\s]*(\$?[\d,]+\.\d{2})/i);
  res.minimumPayment = grab(/minimum (?:payment|amount) due[:\s]*(\$?[\d,]+\.\d{2})/i);
  const due = all.match(new RegExp(String.raw`payment due date[:\s]*(${DATE})`, "i"));
  if (due) res.dueDate = toISO(due[1], year, endMonth) ?? undefined;
  const apr = all.match(/purchases?[^\n]{0,40}?(\d{1,2}\.\d{2})\s?%/i) ?? all.match(/annual percentage rate[^\n]{0,40}?(\d{1,2}\.\d{2})\s?%/i);
  if (apr) res.apr = +apr[1];
  const mask = all.match(/(?:ending in|account (?:number|no\.?|#)?[:\s]*(?:[x*•.]+[\s-]?)+|card (?:number|ending)[:\s]*(?:[x*•.]+[\s-]?)*)\s*(\d{4})\b/i);
  if (mask) res.last4 = mask[1];

  const lineRe = new RegExp(String.raw`^(${DATE})\s+(?:(${DATE})\s+)?(.+?)\s+(${MONEY})(?:\s+(${MONEY}))?\s*$`, "i");
  let section: "in" | "out" | undefined;
  for (const raw of lines) {
    const l = raw.replace(/\s+/g, " ").trim();
    if (!l) continue;
    const m = l.match(lineRe);
    if (!m) {
      // section headers on bank statements
      if (l.length < 60) {
        if (/^(deposits|credits|additions|deposits and (other )?(additions|credits)|payments and (other )?credits)\b/i.test(l)) section = "in";
        else if (/^(withdrawals|debits|subtractions|checks|purchases|card (purchases|transactions)|atm|fees|electronic withdrawals|other withdrawals|purchases and adjustments)\b/i.test(l)) section = "out";
      }
      continue;
    }
    const date = toISO(m[1], year, endMonth) ?? (m[2] ? toISO(m[2], year, endMonth) : null);
    const desc = m[3].trim();
    if (!date || /^(beginning|opening|previous|ending|closing|new) balance|^total|^balance/i.test(desc)) continue;
    // With a running-balance column, the transaction amount is the first money value.
    const amt = money(m[4]);
    if (!amt || !amt.cents) continue;
    let positive: boolean;
    if (isCard) positive = amt.neg || amt.credit || (CARD_CREDIT_WORDS.test(desc) && !/purchase/i.test(desc));
    else if (amt.neg) positive = false;
    else if (section) positive = section === "in";
    else positive = IN_WORDS.test(desc);
    res.lines.push({ date, description: desc, amount: positive ? amt.cents : -amt.cents });
  }
  markLikelyRepeats(res.lines);
  return res;
}

/** Without AI: flag the obvious regular payments so even one statement shows upcoming bills. */
function markLikelyRepeats(lines: StatementLine[]) {
  const byKey = new Map<string, StatementLine[]>();
  for (const l of lines) {
    const k = (l.amount < 0 ? "out:" : "in:") + merchantKey(cleanMerchant(l.description));
    byKey.set(k, [...(byKey.get(k) ?? []), l]);
  }
  for (const group of byKey.values()) {
    const l = group[0];
    const g = guessCategory({ id: "", accountId: "", date: l.date, amount: l.amount, rawName: l.description, pending: false, source: "statement" }, cleanMerchant(l.description), new Map());
    if (TRANSFER_RE.test(l.description) && !["bills", "housing", "subscriptions"].includes(g.category)) continue;
    let p: Period | undefined;
    const sorted = [...group].sort((a, b) => a.date.localeCompare(b.date));
    const gap = sorted.length >= 2 ? daysBetween(sorted[0].date, sorted[1].date) : 0;
    if (l.amount > 0) { if (g.category === "income" && /payroll|dir(ect)? dep|salary/i.test(l.description)) p = gap >= 12 && gap <= 16 ? "biweekly" : gap >= 6 && gap <= 8 ? "weekly" : "monthly"; }
    else if (["subscriptions", "bills", "housing"].includes(g.category) && g.confidence >= 0.7) p = "monthly";
    if (p) for (const x of group) x.repeats = p;
  }
}

/** Stable ids: same date, amount and description (and how many identical ones came before). */
export function statementToTxns(lines: StatementLine[], accountId: string): IncomingTxn[] {
  const counts = new Map<string, number>();
  return lines.map((l) => {
    const base = `${l.date}|${l.amount}|${l.description.toUpperCase().replace(/\s+/g, " ")}`;
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    const t: IncomingTxn = { externalId: "stmt:" + hashStr(base).toString(36) + ":" + n, accountId, date: l.date, amount: l.amount, rawName: l.description, pending: false, source: "statement" };
    if (l.merchant) t.merchantName = l.merchant;
    if (l.about) t.about = l.about;
    if (l.category) t.suggestedCategory = l.category;
    if (l.repeats && l.repeats !== "none") t.repeats = l.repeats;
    return t;
  });
}

/** Next expected date after `last` for a repeating charge. */
export function nextExpected(last: ISODate, p: Period, today: ISODate): ISODate {
  const step = (d: ISODate): ISODate => {
    const dt = new Date(d + "T12:00:00");
    if (p === "weekly") dt.setDate(dt.getDate() + 7);
    else if (p === "biweekly") dt.setDate(dt.getDate() + 14);
    else if (p === "semimonthly") dt.setDate(dt.getDate() + 15);
    else if (p === "yearly") dt.setFullYear(dt.getFullYear() + 1);
    else { const day = dt.getDate(); dt.setDate(1); dt.setMonth(dt.getMonth() + 1); dt.setDate(Math.min(day, new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate())); }
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`;
  };
  let d = step(last), guard = 0;
  while (d < today && guard++ < 500) d = step(d);
  return d;
}
