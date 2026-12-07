import { describe, it, expect } from "vitest";
import { emptyState, type Account, type AppState, type Txn } from "../shared/types";
import { reduce, type Action, type IncomingTxn } from "../shared/reducer";
import { buildLedger, totals, balances } from "../shared/engine";
import { friendBalances } from "../shared/splits";
import { cleanMerchant } from "../shared/merchant";
import { payoff, statementView } from "../shared/credit";
import { safeToSpend, type PlanInputs } from "../shared/planning";
import { csvToTxns, parseCSV, guessMapping } from "../shared/csv";
import { buildDemoState } from "../shared/demo";
import { computeModel } from "../shared/model";
import { shortfallRisk } from "../shared/planning";
import { allocate } from "../shared/util";

const NOW = "2026-12-01T10:00:00Z";
const acct = (id: string, type: Account["type"], extra: Partial<Account> = {}): Account => ({ id, name: id, type, balance: 0, balanceMode: "reported", spendable: type === "checking", source: "manual", ...extra });
const inc = (p: Partial<IncomingTxn> & Pick<IncomingTxn, "externalId" | "accountId" | "amount" | "date">): IncomingTxn => ({ rawName: "STORE", pending: false, source: "plaid", ...p });
function setup(accounts: Account[], txns: IncomingTxn[] = []): AppState {
  let s: AppState = { ...emptyState(), accounts };
  if (txns.length) s = reduce(s, { type: "ingest", txns, now: NOW });
  return s;
}
const run = (s: AppState, ...as: Action[]) => as.reduce(reduce, s);
const spend = (s: AppState) => totals(buildLedger(s), "2000-01-01", "2100-01-01");

describe("1. pending → posted", () => {
  it("a $22 pending dinner that posts as $27 is one $27 dinner", () => {
    let s = setup([acct("card", "credit")], [inc({ externalId: "p1", accountId: "card", amount: -2200, date: "2026-11-20", rawName: "OLIVE BISTRO", pending: true })]);
    const id = s.txns[0].id;
    s = run(s, { type: "updateTxn", id, patch: { note: "date night" } }, { type: "setCategory", id, category: "gifts", scope: "one", ruleId: "r", now: NOW });
    s = run(s, { type: "ingest", now: NOW, txns: [inc({ externalId: "x1", pendingExternalId: "p1", accountId: "card", amount: -2700, date: "2026-11-22", rawName: "OLIVE BISTRO" })] });
    expect(s.txns).toHaveLength(1);
    expect(spend(s).spend).toBe(2700);
    expect(s.txns[0]).toMatchObject({ id, note: "date night", userCategory: "gifts", pending: false, postedFrom: { amount: -2200 } });
  });
  it("matches without a bank link using merchant, date and a tip-sized change", () => {
    let s = setup([acct("card", "credit")], [inc({ externalId: "p1", accountId: "card", amount: -2200, date: "2026-11-20", rawName: "TST* OLIVE BISTRO", pending: true })]);
    s = run(s, { type: "ingest", now: NOW, txns: [inc({ externalId: "x9", accountId: "card", amount: -2700, date: "2026-11-21", rawName: "OLIVE BISTRO" })] });
    expect(s.txns.filter((t) => !t.removed)).toHaveLength(1);
    expect(spend(s).spend).toBe(2700);
  });
  it("re-splits an equal split when the tip posts", () => {
    let s = setup([acct("card", "credit")], [inc({ externalId: "p1", accountId: "card", amount: -2200, date: "2026-11-20", pending: true })]);
    const id = s.txns[0].id;
    s = run(s, { type: "addPerson", person: { id: "sam", name: "Sam" } }, { type: "addSplit", split: { id: "sp", txnId: id, description: "x", date: "2026-11-20", total: 2200, mode: "equal", shares: [{ personId: "sam", amount: 1100 }], createdAt: NOW } });
    s = run(s, { type: "ingest", now: NOW, txns: [inc({ externalId: "x1", pendingExternalId: "p1", accountId: "card", amount: -2700, date: "2026-11-21" })] });
    expect(friendBalances(s).total).toBe(1350);
    expect(spend(s).spend).toBe(1350);
  });
});

describe("2–3. card payments and transfers", () => {
  it("an $80 purchase plus its $80 payment is $80 of spending", () => {
    const s = setup([acct("chk", "checking"), acct("card", "credit")], [
      inc({ externalId: "a", accountId: "card", amount: -8000, date: "2026-11-01", rawName: "BOOKSTORE" }),
      inc({ externalId: "b", accountId: "chk", amount: -8000, date: "2026-11-20", rawName: "CHASE CREDIT CRD AUTOPAY" }),
      inc({ externalId: "c", accountId: "card", amount: 8000, date: "2026-11-21", rawName: "PAYMENT THANK YOU" }),
    ]);
    const t = spend(s);
    expect(t.spend).toBe(8000);
    expect(t.income).toBe(0);
  });
  it("moving money between my accounts is neither spending nor income", () => {
    const s = setup([acct("chk", "checking"), acct("sav", "savings")], [
      inc({ externalId: "a", accountId: "chk", amount: -10000, date: "2026-11-03", rawName: "ONLINE TRANSFER TO SAVINGS" }),
      inc({ externalId: "b", accountId: "sav", amount: 10000, date: "2026-11-03", rawName: "ONLINE TRANSFER FROM CHECKING" }),
    ]);
    expect(spend(s)).toMatchObject({ spend: 0, income: 0 });
  });
  it("bank interest and dividends count as income, not transfers", () => {
    const s = setup([acct("sav", "savings")], [inc({ externalId: "i", accountId: "sav", amount: 42, date: "2026-11-28", rawName: "INTEREST PAYMENT", bankCategory: "TRANSFER_IN" })]);
    expect(spend(s).income).toBe(42);
  });
  it("credit cards, loans and investments are never spendable", () => {
    let s = setup([acct("card", "credit", { balance: 5000 })]);
    s = run(s, { type: "updateAccount", id: "card", patch: { spendable: true } });
    expect(s.accounts[0].spendable).toBe(false);
    expect(balances(s).spendableCash).toBe(0);
  });
});

describe("4–5. splits and repayments", () => {
  it("$120 split 4 ways: $30 mine, $90 owed; $20 back leaves $70 and that person owes $10", () => {
    let s = setup([acct("chk", "checking")], [
      inc({ externalId: "g", accountId: "chk", amount: -12000, date: "2026-11-10", rawName: "COSTCO" }),
      inc({ externalId: "v", accountId: "chk", amount: 2000, date: "2026-11-12", rawName: "VENMO CASHOUT MAYA" }),
    ]);
    const g = s.txns.find((t) => t.externalId === "g")!.id, v = s.txns.find((t) => t.externalId === "v")!.id;
    s = run(s, ...["maya", "jo", "sam"].map((id) => ({ type: "addPerson", person: { id, name: id } } as Action)),
      { type: "addSplit", split: { id: "sp", txnId: g, description: "groceries", date: "2026-11-10", total: 12000, mode: "equal", shares: [{ personId: "maya", amount: 3000 }, { personId: "jo", amount: 3000 }, { personId: "sam", amount: 3000 }], createdAt: NOW } });
    expect(spend(s).spend).toBe(3000);
    expect(friendBalances(s).total).toBe(9000);
    s = run(s, { type: "addRepayment", repayment: { id: "r1", personId: "maya", amount: 2000, date: "2026-11-12", txnId: v, createdAt: NOW } });
    const fb = friendBalances(s);
    expect(fb.total).toBe(7000);
    expect(fb.people.find((p) => p.personId === "maya")!.owed).toBe(1000);
    expect(spend(s)).toMatchObject({ spend: 3000, income: 0 }); // repayment isn't income
    s = run(s, { type: "deleteRepayment", id: "r1" });
    expect(friendBalances(s).total).toBe(9000);
  });
  it("one partial repayment can cover several purchases, oldest first", () => {
    let s = setup([acct("chk", "checking")]);
    s = run(s, { type: "addPerson", person: { id: "alex", name: "Alex" } },
      { type: "addSplit", split: { id: "a", description: "dinner", date: "2026-11-01", total: 6400, mode: "equal", shares: [{ personId: "alex", amount: 3200 }], createdAt: NOW } },
      { type: "addSplit", split: { id: "b", description: "movie", date: "2026-11-05", total: 2800, mode: "equal", shares: [{ personId: "alex", amount: 1400 }], createdAt: NOW } },
      { type: "addRepayment", repayment: { id: "r", personId: "alex", amount: 4000, date: "2026-11-09", createdAt: NOW } });
    expect(s.repayments[0].allocations).toEqual([{ splitId: "a", amount: 3200 }, { splitId: "b", amount: 800 }]);
    expect(friendBalances(s).total).toBe(600);
  });
});

describe("6. refunds", () => {
  it("$45 back on an expected $60 leaves $15 to come; expected money never counts early", () => {
    let s = setup([acct("card", "credit")], [inc({ externalId: "p", accountId: "card", amount: -6000, date: "2026-11-01", rawName: "SHOE STORE" })]);
    const p = s.txns[0].id;
    s = run(s, { type: "addRefund", refund: { id: "rf", txnId: p, amount: 6000, received: [], createdAt: NOW } });
    expect(spend(s).spend).toBe(6000);
    s = run(s, { type: "ingest", now: NOW, txns: [inc({ externalId: "r", accountId: "card", amount: 4500, date: "2026-11-09", rawName: "SHOE STORE RETURN" })] });
    s = run(s, { type: "linkRefund", id: "rf", txnId: s.txns.find((t) => t.externalId === "r")!.id, amount: 4500 });
    const rf = s.refunds[0];
    expect(rf.amount - rf.received.reduce((a, b) => a + b.amount, 0)).toBe(1500);
    expect(spend(s)).toMatchObject({ spend: 1500, income: 0 });
  });
});

describe("7. no duplicates", () => {
  it("syncing the same data twice changes nothing", () => {
    const batch = [inc({ externalId: "a", accountId: "chk", amount: -500, date: "2026-11-01" }), inc({ externalId: "b", accountId: "chk", amount: -700, date: "2026-11-02" })];
    const s1 = setup([acct("chk", "checking")], batch);
    const s2 = reduce(s1, { type: "ingest", txns: batch, now: NOW });
    expect(s2.txns).toEqual(s1.txns);
  });
  it("importing the same CSV twice adds nothing, but keeps two genuine identical rows", () => {
    const csv = "Date,Description,Amount\n11/01/2026,COFFEE,-4.50\n11/01/2026,COFFEE,-4.50\n11/02/2026,RENT,-450.00\n";
    const rows = parseCSV(csv);
    const { txns } = csvToTxns(rows.slice(1), "chk", guessMapping(rows[0]));
    let s = setup([acct("chk", "checking")]);
    s = run(s, { type: "ingest", txns, now: NOW });
    s = run(s, { type: "ingest", txns, now: NOW });
    expect(s.txns).toHaveLength(3);
    expect(spend(s).spend).toBe(45900);
  });
});

describe("category handling", () => {
  it("my own category is never overwritten by a later sync or rule", () => {
    let s = setup([acct("chk", "checking")], [inc({ externalId: "a", accountId: "chk", amount: -900, date: "2026-11-01", rawName: "BLUE DOOR" })]);
    const id = s.txns[0].id;
    s = run(s, { type: "setCategory", id, category: "dining", scope: "one", ruleId: "r1", now: NOW });
    s = run(s, { type: "ingest", now: NOW, txns: [inc({ externalId: "a", accountId: "chk", amount: -900, date: "2026-11-01", rawName: "BLUE DOOR", bankCategory: "GENERAL_MERCHANDISE" })] });
    expect(buildLedger(s)[0].category).toBe("dining");
  });
  it("split one charge across categories; parts add up to the exact charge", () => {
    let s = setup([acct("card", "credit")], [inc({ externalId: "t", accountId: "card", amount: -8640, date: "2026-11-01", rawName: "TARGET" })]);
    const id = s.txns[0].id;
    const bad = run(s, { type: "setParts", id, parts: [{ id: "1", category: "groceries", amount: 5000 }] });
    expect(bad.txns[0].parts).toBeUndefined();
    s = run(s, { type: "setParts", id, parts: [{ id: "1", category: "groceries", amount: 5000 }, { id: "2", category: "shopping", amount: 3640 }] });
    expect(spend(s).byCategory).toMatchObject({ groceries: 5000, shopping: 3640 });
  });
  it("cleans merchant names", () => {
    expect(cleanMerchant("PURCHASE AUTHORIZED ON 12/03 TST* JOE'S PIZZA")).toBe("Joe's Pizza");
    expect(cleanMerchant("AMZN Mktp US*2K4L19")).toBe("Amazon");
  });
  it("allocates cents exactly", () => {
    expect(allocate(1000, [1, 1, 1])).toEqual([334, 333, 333]);
  });
});

describe("planning", () => {
  it("$600 cash, $450 rent Tuesday, $100 buffer, payday Friday → $50", () => {
    const p: PlanInputs = { today: "2026-12-07", cash: 60000, buffer: 10000, dailyPace: 0, paceDays: 28, events: [
      { key: "r", name: "Rent", date: "2026-12-08", amount: 45000, kind: "bill", category: "housing", seriesKey: "r", status: "confirmed", source: "recurring" },
      { key: "p", name: "Paycheck", date: "2026-12-11", amount: 60000, kind: "income", category: "income", seriesKey: "p", status: "confirmed", source: "recurring" },
    ] };
    const s = safeToSpend(p);
    expect(s.amount).toBe(5000);
    expect(s.tightestDate).toBe("2026-12-08");
  });
});

describe("credit cards", () => {
  it("$500 statement + $80 purchases − $200 payment → $380 current, $300 left", () => {
    let s = setup([acct("card", "credit", { balanceMode: "computed", balance: 50000, statement: { statementBalance: { value: 50000, source: "manual" }, statementDate: { value: "2026-11-10", source: "manual" } } }), acct("chk", "checking")], [
      inc({ externalId: "a", accountId: "card", amount: -8000, date: "2026-11-12", rawName: "STORE" }),
      inc({ externalId: "b", accountId: "card", amount: 20000, date: "2026-11-15", rawName: "PAYMENT THANK YOU" }),
    ]);
    const led = buildLedger(s);
    const v = statementView(s.accounts[0], led, balances(s).byId.card);
    expect(v.currentBalance.value).toBe(38000);
    expect(v.leftOnStatement).toBe(30000);
    expect(v.minimumPayment).toBeUndefined(); // shows "Not known", not $0
  });
  it("payoff examples", () => {
    const a = payoff(120000, 0, 10000, 0, "2026-12-01");
    expect(a.months).toBe(12);
    expect(a.totalInterest).toBe(0);
    expect(payoff(100000, 24, 10000, 0, "2026-12-01").firstMonthInterest).toBe(2000);
    expect(payoff(100000, 24, 1500, 0, "2026-12-01").paysOff).toBe(false);
  });
});

describe("demo data", () => {
  const today = "2026-12-06";
  const s = buildDemoState(today);
  const m = computeModel(s, today);
  it("shows off every feature", () => {
    expect(m.alerts.some((a) => a.type === "duplicate")).toBe(true);
    expect(m.alerts.some((a) => a.type === "large")).toBe(true);
    expect(m.alerts.some((a) => a.type === "price")).toBe(true);
    expect(m.entries.some((e) => e.txn.postedFrom && e.txn.postedFrom.amount === -2200 && e.txn.amount === -2700)).toBe(true);
    expect(m.friends.total).toBeGreaterThan(0);
    expect(s.refunds[0].received[0].amount).toBe(4500);
    const r = shortfallRisk(m.entries, m.plan, "2027-01-05", []);
    expect(r.ok).toBe(true);
  });
  it("every page's totals come from the same ledger", () => {
    const t = totals(m.entries, "2026-12-01", today);
    expect(m.month.totals.spend).toBe(t.spend);
    expect(Object.values(t.byCategory).reduce((a, b) => a! + b!, 0)).toBe(t.spend);
  });
});
