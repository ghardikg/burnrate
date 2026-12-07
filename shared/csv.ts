import type { IncomingTxn } from "./reducer";
import type { Account, ISODate } from "./types";
import { hashStr, parseMoney } from "./util";

export function parseCSV(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

function parseDate(s: string): ISODate | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? "20" + m[3] : m[3]; return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`; }
  return null;
}

export interface CsvMapping { date: number; description: number; amount?: number; debit?: number; credit?: number; invert: boolean }

export function guessMapping(header: string[], account?: Account): CsvMapping {
  const h = header.map((x) => x.toLowerCase().trim());
  const find = (...names: string[]) => h.findIndex((x) => names.some((n) => x === n || x.includes(n)));
  const date = Math.max(0, find("transaction date", "posting date", "date", "posted"));
  const description = Math.max(0, find("description", "merchant", "payee", "name", "memo", "details"));
  const amount = find("amount");
  const debit = find("debit", "withdrawal", "money out");
  const credit = find("credit", "deposit", "money in");
  // Card exports often show purchases as positive numbers.
  const invert = account?.type === "credit";
  if (amount >= 0) return { date, description, amount, invert };
  return { date, description, debit: debit >= 0 ? debit : undefined, credit: credit >= 0 ? credit : undefined, invert: false };
}

/**
 * Rows become IncomingTxns with a stable id built from the row's content and how many
 * identical rows came before it in the file, so importing the same file twice adds nothing.
 */
export function csvToTxns(rows: string[][], accountId: string, map: CsvMapping): { txns: IncomingTxn[]; errors: number } {
  const counts = new Map<string, number>();
  const txns: IncomingTxn[] = [];
  let errors = 0;
  for (const r of rows) {
    const date = parseDate(r[map.date] ?? "");
    const desc = (r[map.description] ?? "").trim();
    let amount: number | null = null;
    if (map.amount !== undefined) { amount = parseMoney(r[map.amount] ?? ""); if (amount !== null && map.invert) amount = -amount; }
    else {
      const d = map.debit !== undefined ? parseMoney(r[map.debit] ?? "") : null;
      const c = map.credit !== undefined ? parseMoney(r[map.credit] ?? "") : null;
      if (d) amount = -Math.abs(d); else if (c) amount = Math.abs(c);
    }
    if (!date || !desc || amount === null || amount === 0) { errors++; continue; }
    const base = `${date}|${amount}|${desc.toUpperCase().replace(/\s+/g, " ")}`;
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    txns.push({ externalId: "csv:" + hashStr(base).toString(36) + ":" + n, accountId, date, amount, rawName: desc, pending: false, source: "csv" });
  }
  return { txns, errors };
}
