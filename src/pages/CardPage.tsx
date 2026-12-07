import { useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useApp } from "../store";
import { Icons as I, Seg, MoneyInput, toCents, centsToInput, Field, Sheet, SourceTag, TxnRow, Empty } from "../ui";
import { LineChart, Legend } from "../charts";
import { statementView, payoff } from "../../shared/credit";
import type { StatementInfo } from "../../shared/types";
import { fmtDate, fmtMoney } from "../../shared/util";
import { FeatureTip } from "../components/Tour";

const NK = <span className="faint">Not known</span>;

export function CardPage() {
  const { id } = useParams();
  const { state, model: m, dispatch, toast } = useApp();
  const a = state.accounts.find((x) => x.id === id && x.type === "credit");
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState<"100" | "150" | "own">(a?.plannedPayment && ![10000, 15000].includes(a.plannedPayment) ? "own" : a?.plannedPayment === 15000 ? "150" : "100");
  const [own, setOwn] = useState(centsToInput(a?.plannedPayment ?? 20000));
  const [extra, setExtra] = useState("");
  const [showTable, setShowTable] = useState(false);
  const v = a ? statementView(a, m.entries, m.balances.byId[a.id] ?? 0) : null;
  const monthly = choice === "100" ? 10000 : choice === "150" ? 15000 : toCents(own) ?? 0;
  const extraC = toCents(extra) ?? 0;
  const apr = v?.apr?.value;
  const start = m.today.slice(0, 8) + "01";
  const res = useMemo(() => (v && apr !== undefined ? payoff(v.currentBalance.value, apr, monthly, extraC, start) : null), [v, apr, monthly, extraC, start]);
  const noExtra = useMemo(() => (v && apr !== undefined && extraC > 0 ? payoff(v.currentBalance.value, apr, monthly, 0, start) : null), [v, apr, monthly, extraC, start]);
  const minOnly = useMemo(() => (v && apr !== undefined && v.minimumPayment && v.minimumPayment.value < monthly ? payoff(v.currentBalance.value, apr, v.minimumPayment.value, 0, start) : null), [v, apr, monthly, start]);
  if (!a || !v) return <div className="card"><Empty title="Card not found"><Link to="/plan?tab=cards">Back</Link></Empty></div>;

  const Row = ({ label, children, source }: { label: string; children: React.ReactNode; source?: "bank" | "manual" | "computed" }) => (
    <div className="row between" style={{ padding: "6px 0" }}><span className="muted bold">{label}</span><span className="row" style={{ gap: 8 }}><span className="num bold">{children}</span><SourceTag source={source} /></span></div>
  );
  return (
    <>
      <FeatureTip id="card" />
      <Link to="/plan?tab=cards" className="btn btn-text" style={{ alignSelf: "flex-start" }}><I.ArrowLeft size={18} /> Credit cards</Link>
      <h1>{a.name}{a.mask ? <span className="muted" style={{ fontSize: 18 }}> ··{a.mask}</span> : null}</h1>
      <div className="grid2">
        <div className="stack-l">
          <div className="card">
            <div className="card-title"><h2>Statement</h2><button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}><I.Pencil size={14} /> Enter figures</button></div>
            <Row label="Last statement balance" source={v.statementBalance?.source}>{v.statementBalance ? fmtMoney(v.statementBalance.value) : NK}</Row>
            <Row label="Statement date" source={v.statementDate?.source}>{v.statementDate ? fmtDate(v.statementDate.value) : NK}</Row>
            <Row label="Due date" source={v.dueDate?.source}>{v.dueDate ? fmtDate(v.dueDate.value, { weekday: "short", month: "short", day: "numeric" }) : NK}</Row>
            <Row label="Minimum payment" source={v.minimumPayment?.source}>{v.minimumPayment ? fmtMoney(v.minimumPayment.value) : NK}</Row>
            <hr className="divider" />
            <Row label="Payments since statement" source={v.paymentsSince !== undefined ? "computed" : undefined}>{v.paymentsSince !== undefined ? fmtMoney(v.paymentsSince) : NK}</Row>
            <Row label="New purchases since" source={v.purchasesSince !== undefined ? "computed" : undefined}>{v.purchasesSince !== undefined ? fmtMoney(v.purchasesSince) : NK}</Row>
            <Row label="Current balance" source={v.currentBalance.source}>{fmtMoney(v.currentBalance.value)}</Row>
            <div className="inset row between" style={{ marginTop: 8 }}><span className="bold">Left to pay on statement</span><span className="mid">{v.leftOnStatement !== undefined ? fmtMoney(v.leftOnStatement) : NK}</span></div>
            {v.leftOnStatement !== undefined && v.leftOnStatement > 0 && <p className="small muted" style={{ marginTop: 8 }}>Paying the statement balance in full by the due date usually avoids interest on new purchases.</p>}
            <Row label="APR" source={v.apr?.source}>{v.apr ? v.apr.value + "%" : NK}</Row>
            <Row label="Available credit">{v.available !== undefined ? fmtMoney(v.available) : NK}</Row>
          </div>
          <div className="card">
            <div className="card-title"><h2>Recent on this card</h2><Link to={`/activity?account=${a.id}`} className="small">See all</Link></div>
            <div className="list">{v.recent.map((e) => <TxnRow key={e.txn.id} e={e} />)}</div>
          </div>
        </div>

        <div className="card stack">
          <h2>Payoff simulator</h2>
          {apr === undefined ? <div className="warnbox"><I.Info size={18} />Enter this card's APR (on your statement) to see a payoff plan.<button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Enter APR</button></div> : <>
            <p className="small muted">Starting from {fmtMoney(v.currentBalance.value)} at {apr}% APR. Assumes no new purchases.</p>
            <Seg label="Monthly payment" value={choice} onChange={setChoice} options={[{ v: "100", label: "$100" }, { v: "150", label: "$150" }, { v: "own", label: "My own" }]} />
            {choice === "own" && <Field label="Monthly payment"><MoneyInput value={own} onChange={setOwn} /></Field>}
            <Field label="One-time extra payment (optional)"><MoneyInput value={extra} onChange={setExtra} placeholder="0.00" /></Field>
            {res && (!res.paysOff ? (
              <div className="error"><b>Never pays off.</b> {fmtMoney(monthly)}/month doesn't cover the {fmtMoney(res.firstMonthInterest)} of interest added each month, so the balance keeps growing.</div>
            ) : (
              <>
                <div className="kpis">
                  <div className="kpi"><div className="label">Paid off</div><div className="v">{res.payoffDate ? fmtDate(res.payoffDate, { month: "short", year: "numeric" }) : "Now"}</div></div>
                  <div className="kpi"><div className="label">Payments</div><div className="v">{res.months}</div></div>
                  <div className="kpi"><div className="label">Total interest</div><div className="v neg">{fmtMoney(res.totalInterest)}</div></div>
                  <div className="kpi"><div className="label">Total paid</div><div className="v">{fmtMoney(res.totalPaid)}</div></div>
                </div>
                {noExtra && noExtra.paysOff && <div className="notice">The {fmtMoney(extraC)} extra payment saves {fmtMoney(noExtra.totalInterest - res.totalInterest)} in interest and {noExtra.months - res.months} months.</div>}
                {minOnly && <p className="small muted">Interest saved vs paying only the {fmtMoney(v.minimumPayment!.value)} minimum: <b className="pos">{minOnly.paysOff ? fmtMoney(minOnly.totalInterest - res.totalInterest) : "a lot (the minimum never pays it off)"}</b>.</p>}
                <p className="small muted">First month's interest: {fmtMoney(res.firstMonthInterest)}.</p>
                <LineChart ariaLabel="Card balance over time" labels={["Now", ...res.schedule.map((r) => fmtDate(r.date, { month: "short", year: "2-digit" }))]}
                  series={[{ name: "Balance", color: "var(--terra)", values: [v.currentBalance.value, ...res.schedule.map((r) => r.endBalance)] }]} height={180} />
                <button className="btn btn-text btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setShowTable(!showTable)}>{showTable ? "Hide" : "Show"} month-by-month schedule</button>
                {showTable && <div className="scroll-x" style={{ maxHeight: 320, overflowY: "auto" }}>
                  <table className="tbl"><thead><tr><th>Month</th><th className="r">Interest</th><th className="r">Payment</th><th className="r">Balance</th></tr></thead><tbody>
                    {res.schedule.map((r) => <tr key={r.month}><td>{fmtDate(r.date, { month: "short", year: "numeric" })}</td><td className="r">{fmtMoney(r.interest)}</td><td className="r">{fmtMoney(r.payment)}</td><td className="r">{fmtMoney(r.endBalance)}</td></tr>)}
                  </tbody></table>
                </div>}
                <Legend items={[{ label: "Balance owed", color: "var(--terra)", kind: "line" }]} />
              </>
            ))}
            <button className="btn btn-primary" disabled={!monthly} onClick={() => { const prev = a.plannedPayment; dispatch({ type: "updateAccount", id: a.id, patch: { plannedPayment: monthly } }); toast(`Planned ${fmtMoney(monthly)}/month. It now shows in your forecast.`, () => dispatch({ type: "updateAccount", id: a.id, patch: { plannedPayment: prev } })); }}>
              {a.plannedPayment === monthly ? "This is your planned payment" : "Save as my planned payment"}
            </button>
            {a.plannedPayment && a.plannedPayment !== monthly && <p className="small muted">Current plan: {fmtMoney(a.plannedPayment)}/month.</p>}
          </>}
        </div>
      </div>
      {editing && <StatementSheet id={a.id} onClose={() => setEditing(false)} />}
    </>
  );
}

function StatementSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { state, dispatch } = useApp();
  const a = state.accounts.find((x) => x.id === id)!;
  const st = a.statement ?? {};
  const [bal, setBal] = useState(centsToInput(st.statementBalance?.value));
  const [sdate, setSdate] = useState(st.statementDate?.value ?? "");
  const [due, setDue] = useState(st.dueDate?.value ?? "");
  const [min, setMin] = useState(centsToInput(st.minimumPayment?.value));
  const [apr, setApr] = useState(st.apr ? String(st.apr.value) : "");
  const save = () => {
    const next: StatementInfo = { ...st };
    const set = (k: keyof StatementInfo, val: unknown, old?: { value: unknown; source: string }) => {
      if (val === undefined || val === null || val === "") { if (old && old.source === "manual") delete next[k]; return; }
      if (old && old.value === val) return;
      (next as Record<string, unknown>)[k] = { value: val, source: "manual" };
    };
    set("statementBalance", toCents(bal), st.statementBalance);
    set("statementDate", (sdate || undefined), st.statementDate);
    set("dueDate", (due || undefined), st.dueDate);
    set("minimumPayment", toCents(min), st.minimumPayment);
    set("apr", (apr ? Number(apr) : undefined), st.apr);
    dispatch({ type: "updateAccount", id, patch: { statement: next } });
    onClose();
  };
  return (
    <Sheet title="Statement figures" onClose={onClose}>
      <div className="stack">
        <p className="small muted">Fill in what your bank didn't provide. Leave anything you don't know blank and it shows as "Not known".</p>
        <div className="grid3" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <Field label="Statement balance"><MoneyInput value={bal} onChange={setBal} /></Field>
          <Field label="Statement date"><input type="date" className="input" value={sdate} onChange={(e) => setSdate(e.target.value)} /></Field>
          <Field label="Due date"><input type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
          <Field label="Minimum payment"><MoneyInput value={min} onChange={setMin} /></Field>
          <Field label="APR (%)"><input className="input" inputMode="decimal" value={apr} onChange={(e) => setApr(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="e.g. 24.99" /></Field>
        </div>
        <button className="btn btn-primary" onClick={save}>Save</button>
      </div>
    </Sheet>
  );
}
