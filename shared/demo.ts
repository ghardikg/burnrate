// Sample data for "Explore with sample data". Built by running the real reducer
// (ingest, pending→posted, splits, refunds), so demo mode exercises the same code.

import type { Account, AppState, ISODate, Txn } from "./types";
import { emptyState } from "./types";
import { reduce, txnIdFor, type IncomingTxn, type Action } from "./reducer";
import { addDays, addMonths, daysBetween, rng, sum, toDate } from "./util";

export function buildDemoState(today: ISODate): AppState {
  const r = rng(20240917);
  const between = (a: number, b: number) => Math.round(a + r() * (b - a));
  const now = today + "T09:00:00.000Z";
  const START = -125;
  const dates: ISODate[] = [];
  for (let d = START; d <= 0; d++) dates.push(addDays(today, d));

  const acc = (a: Partial<Account> & Pick<Account, "id" | "name" | "type">): Account => ({ balance: 0, balanceMode: "reported", spendable: a.type === "checking" || a.type === "cash", source: "demo", institution: "Sample Bank", ...a });
  const accounts: Account[] = [
    acc({ id: "chk", name: "Everyday Checking", type: "checking", mask: "4821" }),
    acc({ id: "cash", name: "Cash", type: "cash", balanceMode: "computed", balance: 4000, source: "manual", institution: undefined }),
    acc({ id: "sav", name: "Savings", type: "savings", mask: "7730" }),
    acc({ id: "card", name: "Student Rewards Card", type: "credit", mask: "9014", creditLimit: 200000 }),
    acc({ id: "inv", name: "Roth IRA", type: "investment", mask: "3307", balance: 86012 }),
    acc({ id: "loan", name: "Student Loan", type: "loan", mask: "5521", balance: 540000 }),
  ];

  const posted: IncomingTxn[] = [];
  let n = 0;
  const add = (accountId: string, date: ISODate, amount: number, rawName: string, extra: Partial<IncomingTxn> = {}) => {
    const t: IncomingTxn = { externalId: `demo-${++n}`, accountId, date, amount, rawName, pending: false, source: "demo", ...extra };
    posted.push(t);
    return t;
  };
  const idOf = (t: IncomingTxn) => txnIdFor("demo", t.accountId + "|" + t.externalId);

  const stmtDate = addDays(today, -18);
  const stmtDay = Number(stmtDate.slice(8));
  const payEpoch = "2024-01-05"; // a Friday

  for (const d of dates) {
    const dom = Number(d.slice(8));
    const dow = toDate(d).getUTCDay();
    const ago = daysBetween(d, today);
    // income & bills on checking
    if (daysBetween(payEpoch, d) % 14 === 0) add("chk", d, between(58000, 66000), "CAMPUS DINING SVCS PAYROLL DIR DEP");
    if (dom === 1) add("chk", d, -45000, "OAKWOOD APTS RENT");
    if (dom === 3) { const t = add("chk", d, -10000, "ONLINE TRANSFER TO SAVINGS XXXXXX7730"); add("sav", d, 10000, "ONLINE TRANSFER FROM CHECKING XXXXXX4821"); void t; }
    if (dom === 12) add("chk", d, -between(4800, 6900), "CITY POWER & LIGHT BILL PAY");
    if (dom === 18) add("chk", d, -6000, "XFINITY INTERNET");
    if (dom === 22) add("chk", d, -3500, "T-MOBILE AUTO PAY");
    if (dom === 28) add("sav", d, between(36, 44), "INTEREST PAYMENT");
    // subscriptions on the card
    if (dom === 9) add("card", d, ago < 35 ? -1199 : -1099, "SPOTIFY USA");
    if (dom === 14) add("card", d, -1549, "NETFLIX.COM");
    if (dom === 5) add("card", d, -2299, "ADOBE *CREATIVE CLOUD");
    if (dom === 20) add("card", d, -299, "APPLE.COM/BILL");
    // everyday spending
    if (ago < 2) continue; // the last two days are pending, added below
    if (dow === 0 || (dow === 3 && r() < 0.6)) add("card", d, -between(3200, 5600), "TRADER JOE'S #552 QPS");
    if ([1, 3, 4].includes(dow) && r() < 0.8) add("card", d, -between(495, 725), "STARBUCKS STORE 08812");
    if (dow === 2 && r() < 0.85) add("card", d, -between(1095, 1340), "CHIPOTLE 2291");
    if (dow === 5 && r() < 0.55) add("card", d, -between(1700, 2450), "PURCHASE AUTHORIZED ON " + d.slice(5, 7) + "/" + d.slice(8) + " TST* JOE'S PIZZA");
    if (dow === 6 && r() < 0.7) add("card", d, -between(890, 1650), "UBER *TRIP HELP.UBER.COM");
    if (dow === 4 && r() < 0.45 && ago > 12) add("card", d, -between(1499, 3899), "AMZN Mktp US*2K4L19");
    if (dom === 16 && r() < 0.7) add("card", d, -between(899, 1899), "CVS/PHARMACY #04411");
    if (dow === 6 && r() < 0.25) add("card", d, -between(1200, 2600), "DOORDASH*THAI EXPRESS");
  }

  // Statement cycles on the card: earlier statements paid in full; the current one partly paid.
  const cardOwedAt = (d: ISODate) => -sum(posted.filter((t) => t.accountId === "card" && t.date <= d).map((t) => t.amount));
  // specials (added before computing the statement so it's consistent)
  const target = add("card", addDays(today, -15), -8640, "TARGET 00012345 BERKELEY CA");
  const costco = add("card", addDays(today, -20), -12000, "COSTCO WHSE #0412");
  const thai = add("card", addDays(today, -27), -6400, "THAI BASIL KITCHEN");
  const movie = add("card", addDays(today, -24), -2800, "AMC THEATRES 4410");
  const shoes = add("card", addDays(today, -26), -6000, "SNEAKER DEPOT ONLINE");
  const bigAmazon = add("card", addDays(today, -9), -28999, "AMZN Mktp US*9Z1QQ0");
  add("card", addDays(today, -6), -3450, "CAMPUS BOOKSTORE 0021");
  add("card", addDays(today, -5), -3450, "CAMPUS BOOKSTORE 0021");
  add("card", addDays(today, -11), -1450, "SQ *BLUE DOOR LLC");
  add("card", addDays(today, -40), -5999, "STEAMGAMES.COM 4259522985");
  const refundIn = add("card", addDays(today, -8), 4500, "SNEAKER DEPOT ONLINE RETURN");

  for (let k = 4; k >= 1; k--) {
    const sd = addMonths(stmtDate, -k, stmtDay);
    const owed = cardOwedAt(sd);
    if (owed > 0 && addDays(sd, 22) < stmtDate) {
      add("card", addDays(sd, 22), owed, "PAYMENT THANK YOU - WEB");
      add("chk", addDays(sd, 22), -owed, "STUDENT CARD AUTOPAY PAYMENT");
    }
  }
  const statementBalance = cardOwedAt(stmtDate);
  add("card", addDays(stmtDate, 5), 20000, "PAYMENT THANK YOU - WEB");
  add("chk", addDays(stmtDate, 5), -20000, "STUDENT CARD AUTOPAY PAYMENT");

  // friends & cash
  const atm = add("chk", addDays(today, -13), -6000, "ATM WITHDRAWAL 1180 MAIN ST");
  void atm;
  const mayaPay = add("chk", addDays(today, -10), 2000, "VENMO CASHOUT MAYA PATEL");
  const alexPay = add("chk", addDays(today, -7), 4000, "ZELLE FROM ALEX RIVERA");
  add("chk", addDays(today, -3), 3000, "VENMO CASHOUT JORDAN LEE"); // unlinked: shows as a suggestion

  let s: AppState = { ...emptyState(), accounts };
  const act = (a: Action) => { s = reduce(s, a); };
  act({ type: "ingest", txns: posted.sort((a, b) => (a.date < b.date ? -1 : 1)), now });

  // cash account (manual)
  const manual = (accountId: string, date: ISODate, amount: number, rawName: string, id: string): Txn => ({ id, accountId, date, amount, rawName, pending: false, source: "manual", createdAt: now });
  act({ type: "addTxn", txn: manual("cash", addDays(today, -13), 6000, "From ATM", "m_cash_atm") });
  act({ type: "addTxn", txn: manual("cash", addDays(today, -12), -1200, "Farmers market", "m_cash_1") });
  act({ type: "addTxn", txn: manual("cash", addDays(today, -4), -600, "Laundry", "m_cash_2") });

  // pending dinner $22 that posts as $27 with tip — runs through the real pending→posted merge
  const dinnerPending: IncomingTxn = { externalId: "demo-pend-dinner", accountId: "card", date: addDays(today, -3), amount: -2200, rawName: "OLIVE & VINE BISTRO", pending: true, source: "demo" };
  act({ type: "ingest", txns: [dinnerPending], now });
  const dinnerId = idOf(dinnerPending);
  act({ type: "updateTxn", id: dinnerId, patch: { note: "Birthday dinner with Sam" } });
  act({ type: "ingest", txns: [{ ...dinnerPending, externalId: "demo-post-dinner", pendingExternalId: "demo-pend-dinner", date: addDays(today, -2), amount: -2700, pending: false }], now });
  // still pending right now
  act({ type: "ingest", txns: [
    { externalId: "demo-pend-1", accountId: "card", date: addDays(today, -1), amount: -1940, rawName: "TST* JOE'S PIZZA", pending: true, source: "demo" },
    { externalId: "demo-pend-2", accountId: "card", date: today, amount: -1290, rawName: "UBER *TRIP HELP.UBER.COM", pending: true, source: "demo" },
    { externalId: "demo-pend-3", accountId: "card", date: today, amount: -615, rawName: "STARBUCKS STORE 08812", pending: true, source: "demo" },
  ], now });

  // category split (Target receipt)
  act({ type: "setParts", id: idOf(target), parts: [
    { id: "p1", category: "groceries", amount: 4120, label: "Food & snacks" },
    { id: "p2", category: "personal", amount: 1875, label: "Shampoo, toothpaste" },
    { id: "p3", category: "shopping", amount: 2645, label: "Desk lamp" },
  ] });

  // people & splits
  for (const [id, name] of [["maya", "Maya Patel"], ["jordan", "Jordan Lee"], ["sam", "Sam Chen"], ["alex", "Alex Rivera"]]) act({ type: "addPerson", person: { id, name } });
  act({ type: "addSplit", split: { id: "sp_costco", txnId: idOf(costco), description: "Costco groceries", date: costco.date, total: 12000, mode: "equal", shares: [{ personId: "maya", amount: 3000 }, { personId: "jordan", amount: 3000 }, { personId: "sam", amount: 3000 }], createdAt: now } });
  act({ type: "addSplit", split: { id: "sp_thai", txnId: idOf(thai), description: "Thai Basil dinner", date: thai.date, total: 6400, mode: "equal", shares: [{ personId: "alex", amount: 3200 }], createdAt: now } });
  act({ type: "addSplit", split: { id: "sp_movie", txnId: idOf(movie), description: "Movie tickets", date: movie.date, total: 2800, mode: "equal", shares: [{ personId: "alex", amount: 1400 }], createdAt: now } });
  act({ type: "addSplit", split: { id: "sp_dinner", txnId: dinnerId, description: "Olive & Vine dinner", date: addDays(today, -2), total: 2700, mode: "equal", shares: [{ personId: "sam", amount: 1350 }], createdAt: now } });
  act({ type: "addRepayment", repayment: { id: "rp_maya", personId: "maya", amount: 2000, date: mayaPay.date, txnId: idOf(mayaPay), createdAt: now } });
  act({ type: "addRepayment", repayment: { id: "rp_alex", personId: "alex", amount: 4000, date: alexPay.date, txnId: idOf(alexPay), createdAt: now } });

  // expected refund: $60 expected, $45 back so far
  act({ type: "addRefund", refund: { id: "rf_shoes", txnId: idOf(shoes), amount: 6000, received: [], createdAt: now } });
  act({ type: "linkRefund", id: "rf_shoes", txnId: idOf(refundIn), amount: 4500 });
  void bigAmazon;

  // budgets, a learned rule, a past chat-free state
  act({ type: "setBudget", category: "groceries", amount: 25000 });
  act({ type: "setBudget", category: "dining", amount: 15000 });
  act({ type: "setBudget", category: "shopping", amount: 10000 });
  act({ type: "setBudget", category: "transport", amount: 6000 });
  act({ type: "setCategory", id: idOf(posted.find((t) => t.rawName.startsWith("CITY POWER"))!), category: "bills", scope: "merchant", ruleId: "rule_power", now });

  // balances consistent with the transactions
  const flow = (id: string) => sum(s.txns.filter((t) => t.accountId === id && !t.removed).map((t) => t.amount));
  const cardOwed = -flow("card");
  s = reduce(s, { type: "upsertAccounts", accounts: [
    { ...s.accounts.find((a) => a.id === "chk")!, balance: 30000 + flow("chk") },
    { ...s.accounts.find((a) => a.id === "sav")!, balance: 180000 + flow("sav") },
    { ...s.accounts.find((a) => a.id === "card")!, balance: cardOwed, available: 200000 - cardOwed, statement: {
      statementBalance: { value: statementBalance, source: "bank" }, statementDate: { value: stmtDate, source: "bank" },
      dueDate: { value: addDays(stmtDate, 25), source: "bank" }, minimumPayment: { value: 3500, source: "bank" }, apr: { value: 24.99, source: "bank" },
    } },
  ] });
  return s;
}
