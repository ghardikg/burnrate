import type { Account, Cents, ISODate } from "./types";
import type { Entry } from "./engine";
import { addMonths, sum } from "./util";

export interface StatementView {
  statementBalance?: { value: Cents; source: "bank" | "manual" };
  statementDate?: { value: ISODate; source: "bank" | "manual" };
  dueDate?: { value: ISODate; source: "bank" | "manual" };
  minimumPayment?: { value: Cents; source: "bank" | "manual" };
  apr?: { value: number; source: "bank" | "manual" };
  paymentsSince?: Cents;
  purchasesSince?: Cents;
  currentBalance: { value: Cents; source: "bank" | "computed" | "manual" };
  leftOnStatement?: Cents;
  available?: Cents;
  recent: Entry[];
}

/** $500 statement + $80 purchases − $200 payment → $380 current, $300 left on statement. */
export function statementView(a: Account, entries: Entry[], balance: Cents): StatementView {
  const st = a.statement ?? {};
  const mine = entries.filter((e) => e.account.id === a.id);
  const since = st.statementDate?.value;
  let paymentsSince: Cents | undefined, purchasesSince: Cents | undefined;
  if (since) {
    const after = mine.filter((e) => e.txn.date > since);
    paymentsSince = sum(after.filter((e) => e.kind === "transfer" && e.txn.amount > 0).map((e) => e.txn.amount));
    purchasesSince = sum(after.filter((e) => e.kind !== "transfer").map((e) => -e.txn.amount));
  }
  let currentBalance: StatementView["currentBalance"];
  if (a.source === "plaid" || a.source === "demo") currentBalance = { value: balance, source: "bank" };
  else if (st.statementBalance && paymentsSince !== undefined && purchasesSince !== undefined && a.balanceMode !== "computed") currentBalance = { value: st.statementBalance.value + purchasesSince - paymentsSince, source: "computed" };
  else currentBalance = { value: balance, source: a.balanceMode === "computed" ? "computed" : "manual" };
  const leftOnStatement = st.statementBalance && paymentsSince !== undefined ? Math.max(0, st.statementBalance.value - paymentsSince) : undefined;
  return {
    ...st, paymentsSince, purchasesSince, currentBalance, leftOnStatement,
    available: a.creditLimit !== undefined ? a.creditLimit - currentBalance.value : a.available,
    recent: mine.slice(0, 8),
  };
}

export interface PayoffRow { month: number; date: ISODate; startBalance: Cents; interest: Cents; payment: Cents; endBalance: Cents }
export interface PayoffResult {
  paysOff: boolean;
  months: number;
  totalInterest: Cents;
  totalPaid: Cents;
  payoffDate?: ISODate;
  schedule: PayoffRow[];
  firstMonthInterest: Cents;
}
/**
 * Monthly interest = balance × APR / 12, then the payment.
 * $1,000 at 24% → $20 interest in month one. $1,200 at 0% paying $100 → 12 payments.
 */
export function payoff(balance: Cents, aprPercent: number, monthly: Cents, extra: Cents = 0, start: ISODate, maxMonths = 600): PayoffResult {
  const r = aprPercent / 100 / 12;
  let bal = balance;
  const schedule: PayoffRow[] = [];
  let totalInterest = 0, totalPaid = 0;
  const firstMonthInterest = Math.round(balance * r);
  if (bal <= 0) return { paysOff: true, months: 0, totalInterest: 0, totalPaid: 0, payoffDate: start, schedule, firstMonthInterest: 0 };
  for (let m = 1; m <= maxMonths && bal > 0; m++) {
    const interest = Math.round(bal * r);
    const startBalance = bal;
    bal += interest;
    const pay = Math.min(bal, monthly + (m === 1 ? extra : 0));
    bal -= pay;
    totalInterest += interest; totalPaid += pay;
    schedule.push({ month: m, date: addMonths(start, m - 1), startBalance, interest, payment: pay, endBalance: bal });
    if (m >= 2 && bal >= startBalance && pay <= interest) {
      return { paysOff: false, months: Infinity, totalInterest, totalPaid, schedule, firstMonthInterest };
    }
  }
  if (bal > 0) return { paysOff: false, months: Infinity, totalInterest, totalPaid, schedule, firstMonthInterest };
  return { paysOff: true, months: schedule.length, totalInterest, totalPaid, payoffDate: schedule[schedule.length - 1].date, schedule, firstMonthInterest };
}
