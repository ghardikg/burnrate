import { describe, it, expect } from "vitest";
import { emptyState, type AppState } from "../shared/types";
import { reduce } from "../shared/reducer";
import { parseStatementText, statementToTxns, nextExpected } from "../shared/statement";
import { computeModel } from "../shared/model";
import { aboutFromBank } from "../shared/categorize";

const TODAY = "2026-12-06";
const withAccount = (type: "checking" | "credit" = "checking"): AppState =>
  reduce(emptyState(), { type: "addAccount", account: { id: "a1", name: "Acct", type, balance: 100000, balanceMode: "computed", spendable: type === "checking", source: "manual" } });

describe("statement text reader (no AI)", () => {
  it("reads a checking statement with sections, year and account number", () => {
    const r = parseStatementText([
      "Everyday Checking Account number: XXXX-XXXX-7731", "Statement period: 10/01/2026 - 10/31/2026", "Beginning balance $812.40",
      "Deposits and additions", "10/03 DIRECT DEP CAMPUS DINING PAYROLL 642.18",
      "Withdrawals and subtractions", "10/05 SPOTIFY USA 11.99", "10/28 ONLINE TRANSFER TO SAVINGS 100.00", "Ending balance $1,350.39",
    ], TODAY);
    expect(r.accountType).toBe("checking");
    expect(r.last4).toBe("7731");
    expect(r.closingBalance).toBe(135039);
    expect(r.lines.map((l) => [l.date, l.amount])).toEqual([["2026-10-03", 64218], ["2026-10-05", -1199], ["2026-10-28", -10000]]);
  });
  it("reads a card statement: purchases out, payments and returns in, December lines before a January close", () => {
    const r = parseStatementText([
      "Account ending in 9014", "Statement Closing Date: 01/18/2027", "New Balance: $974.98", "Minimum Payment Due: $35.00", "Payment Due Date: 02/13/2027",
      "12/20 12/21 NETFLIX.COM 15.49", "01/02 01/03 PAYMENT THANK YOU -300.00", "01/11 01/12 TARGET RETURN 15.00 CR",
    ], TODAY);
    expect(r.accountType).toBe("credit");
    expect(r.last4).toBe("9014");
    expect(r.dueDate).toBe("2027-02-13");
    expect(r.minimumPayment).toBe(3500);
    expect(r.lines.map((l) => [l.date, l.amount])).toEqual([["2026-12-20", -1549], ["2027-01-02", 30000], ["2027-01-11", 1500]]);
  });
  it("importing the same statement twice adds nothing", () => {
    const lines = [{ date: "2026-10-05", description: "SPOTIFY USA", amount: -1199 }, { date: "2026-10-05", description: "SPOTIFY USA", amount: -1199 }];
    let s = withAccount();
    for (let i = 0; i < 2; i++) s = reduce(s, { type: "ingest", txns: statementToTxns(lines, "a1"), now: TODAY });
    expect(s.txns.length).toBe(2);
  });
});

describe("regular payments from a single statement", () => {
  it("a charge marked monthly becomes a bill with a next date and amount", () => {
    let s = withAccount();
    s = reduce(s, { type: "ingest", now: TODAY, txns: statementToTxns([
      { date: "2026-11-09", description: "SPOTIFY USA", merchant: "Spotify", about: "Music streaming subscription", category: "subscriptions", amount: -1199, repeats: "monthly" },
      { date: "2026-11-10", description: "CHIPOTLE 2231", merchant: "Chipotle", about: "Fast food", category: "dining", amount: -1245, repeats: "none" },
    ], "a1") });
    const m = computeModel(s, TODAY);
    const spotify = m.series.find((x) => x.name === "Spotify");
    expect(spotify).toMatchObject({ kind: "bill", period: "monthly", amount: 1199, nextDate: "2026-12-09", isSubscription: true });
    expect(m.series.find((x) => x.name === "Chipotle")).toBeUndefined();
    const e = m.entries.find((x) => x.merchant === "Chipotle")!;
    expect(e.category).toBe("dining");
  });
  it("Plaid's recurring streams tag transactions, and can untag them", () => {
    let s = withAccount();
    s = reduce(s, { type: "ingest", now: TODAY, txns: [{ externalId: "p1", accountId: "a1", date: "2026-11-20", amount: -6000, rawName: "COMCAST", pending: false, source: "plaid", merchantName: "Xfinity" }] });
    s = reduce(s, { type: "markRepeats", byExternalId: { p1: "monthly" } });
    expect(computeModel(s, TODAY).series.find((x) => x.name === "Xfinity")?.nextDate).toBe("2026-12-20");
    s = reduce(s, { type: "markRepeats", byExternalId: { p1: null } });
    expect(s.txns[0].repeats).toBeUndefined();
  });
  it("a utility autopay is a bill, not a transfer", () => {
    let s = withAccount();
    s = reduce(s, { type: "ingest", now: TODAY, txns: statementToTxns(parseStatementText(["11/14 CITY POWER & LIGHT AUTOPAY 54.80", "11/20 ONLINE TRANSFER TO SAVINGS 100.00"], TODAY).lines, "a1") });
    const m = computeModel(s, TODAY);
    expect(m.entries.find((e) => /POWER/.test(e.txn.rawName))?.kind).toBe("expense");
    expect(m.entries.find((e) => /SAVINGS/.test(e.txn.rawName))?.kind).toBe("transfer");
    expect(m.series.find((x) => /City Power/i.test(x.name))?.nextDate).toBe("2026-12-14");
  });
  it("Plaid categories become plain words", () => {
    expect(aboutFromBank("FOOD_AND_DRINK", "FOOD_AND_DRINK_COFFEE")).toBe("Coffee");
    expect(aboutFromBank("GENERAL_MERCHANDISE", "GENERAL_MERCHANDISE_ONLINE_MARKETPLACES")).toBe("Online marketplaces");
    expect(nextExpected("2026-01-31", "monthly", "2026-02-10")).toBe("2026-02-28");
  });
});
