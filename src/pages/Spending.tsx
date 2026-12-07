import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useApp } from "../store";
import { Icons as I, CatIcon, Progress, Sheet, MoneyInput, toCents, centsToInput, Field, CategorySelect } from "../ui";
import { Donut, LineChart, Legend, type Slice } from "../charts";
import { CAT, SPENDING_CATEGORIES } from "../../shared/categories";
import { monthSummary, dailyCumulative } from "../../shared/engine";
import type { CategoryId } from "../../shared/types";
import { addMonths, fmtMoney, monthKey, monthName, prevMonthKey, daysInMonth } from "../../shared/util";
import { FeatureTip } from "../components/Tour";

export function Spending() {
  const { state, model: m } = useApp();
  const current = monthKey(m.today);
  const [mk, setMk] = useState(current);
  const s = useMemo(() => (mk === current ? m.month : monthSummary(state, m.entries, mk, m.today)), [mk, current, m, state]);
  const earliest = m.entries.reduce((a, e) => (e.txn.date < a ? e.txn.date : a), m.today).slice(0, 7);
  const t = s.totals;

  const top = s.top;
  const slices: Slice[] = top.slice(0, 5).map((x) => ({ id: x.category, label: CAT[x.category].name, value: x.amount, color: CAT[x.category].color }));
  const rest = top.slice(5).reduce((a, x) => a + x.amount, 0);
  if (rest > 0) slices.push({ id: "rest", label: "Everything else", value: rest, color: "#B9AA9D" });

  const dim = daysInMonth(mk), pm = prevMonthKey(mk);
  const thisCum = dailyCumulative(m.entries, mk, s.isCurrent ? s.daysElapsed : dim);
  const lastCum = dailyCumulative(m.entries, pm, daysInMonth(pm));
  const n = Math.max(dim, lastCum.length);
  const labels = Array.from({ length: n }, (_, i) => `${monthName(mk, true)} ${i + 1}`);

  return (
    <>
      <FeatureTip id="spending" />
      <div className="row between wrap">
        <h1>Spending</h1>
        <div className="row" role="group" aria-label="Month">
          <button className="icon-btn" aria-label="Previous month" disabled={mk <= earliest} onClick={() => setMk(addMonths(mk + "-01", -1).slice(0, 7))}><I.ChevronLeft size={18} /></button>
          <span className="bold" style={{ minWidth: 130, textAlign: "center" }}>{monthName(mk)} {mk.slice(0, 4)}</span>
          <button className="icon-btn" aria-label="Next month" disabled={mk >= current} onClick={() => setMk(addMonths(mk + "-01", 1).slice(0, 7))}><I.ChevronRight size={18} /></button>
        </div>
      </div>

      <div className="grid3">
        <div className="card">
          <div className="label">Burn rate</div>
          <div className="big">{fmtMoney(Math.abs(s.burnPerDay))}<span className="small muted">/day</span></div>
          <p className="small muted" style={{ marginTop: 6 }}>What you spend per day on everyday things, leaving out rent, bills and subscriptions. {fmtMoney(Math.abs(t.everyday), { cents: false })} spent over {s.daysElapsed} days.</p>
        </div>
        <div className="card">
          <div className="label">{s.isCurrent ? "Projected for the month" : "Total spent"}</div>
          <div className="big">{fmtMoney(s.projected, { cents: false })}</div>
          <p className="small muted" style={{ marginTop: 6 }}>{s.isCurrent ? `${fmtMoney(t.spend, { cents: false })} so far + your burn rate for the ${s.daysInMonth - s.daysElapsed} days left + bills still due this month.` : `Last month: ${fmtMoney(s.lastFull.spend, { cents: false })}.`}</p>
        </div>
        <div className="card">
          <div className="kpis" style={{ gridTemplateColumns: "1fr" }}>
            <div className="row between"><span className="muted bold">Money in</span><span className="bold pos num">{fmtMoney(t.income)}</span></div>
            <div className="row between"><span className="muted bold">Money out</span><span className="bold num">{fmtMoney(t.spend)}</span></div>
            <hr className="divider" />
            <div className="row between"><span className="bold">Net</span><span className={"bold num " + (t.net >= 0 ? "pos" : "neg")}>{fmtMoney(t.net, { sign: true })}</span></div>
          </div>
          <p className="tiny muted" style={{ marginTop: 8 }}>Transfers, card payments and friends paying you back aren't counted.</p>
        </div>
      </div>

      <div className="grid2">
        <div className="card">
          <div className="card-title"><h2>By category</h2></div>
          {t.spend <= 0 ? <p className="muted">No spending this month yet.</p> : (
            <div className="row wrap" style={{ gap: 24, alignItems: "center" }}>
              <Donut data={slices} center={<div><div className="small muted bold">Spent</div><div className="mid">{fmtMoney(t.spend, { cents: false })}</div></div>} />
              <div className="list grow" style={{ minWidth: 220 }}>
                {top.map((x) => (
                  <Link key={x.category} to={`/activity?category=${x.category}&month=${mk}`} className="list-item">
                    <CatIcon id={x.category} size={34} />
                    <span className="grow bold">{CAT[x.category].name}</span>
                    <span className="small muted">{Math.round((x.amount / t.spend) * 100)}%</span>
                    <span className="amt">{fmtMoney(x.amount)}</span>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="card">
          <div className="card-title"><h2>Pace</h2><span className="small muted">running total</span></div>
          <LineChart ariaLabel={`Running spending total for ${monthName(mk)} compared with ${monthName(pm)}`} labels={labels}
            series={[
              { name: monthName(pm), color: "var(--ink-3)", values: Array.from({ length: n }, (_, i) => lastCum[i] ?? null), dashed: true, width: 2 },
              { name: monthName(mk), color: "var(--terra)", values: Array.from({ length: n }, (_, i) => thisCum[i] ?? null), width: 3 },
            ]} markIndex={thisCum.length - 1} />
          <div style={{ marginTop: 10 }}><Legend items={[{ label: `${monthName(mk)}`, color: "var(--terra)", kind: "line" }, { label: `${monthName(pm)}`, color: "var(--ink-3)", kind: "dash" }]} /></div>
          {s.isCurrent && <p className="small muted" style={{ marginTop: 8 }}>By day {s.daysElapsed}: {fmtMoney(t.spend, { cents: false })} vs {fmtMoney(s.lastSamePoint.spend, { cents: false })} last month.</p>}
        </div>
      </div>

      <Budgets month={mk} byCategory={t.byCategory} />
    </>
  );
}

export function Budgets({ month, byCategory }: { month: string; byCategory: Partial<Record<CategoryId, number>> }) {
  const { state, dispatch, model: m } = useApp();
  const [edit, setEdit] = useState<CategoryId | "new" | null>(null);
  const cats = Object.keys(state.budgets) as CategoryId[];
  const totalB = cats.reduce((a, c) => a + (state.budgets[c] ?? 0), 0);
  const totalS = cats.reduce((a, c) => a + Math.max(0, byCategory[c] ?? 0), 0);
  const isCur = month === monthKey(m.today);
  const frac = isCur ? m.month.daysElapsed / m.month.daysInMonth : 1;
  return (
    <div className="card">
      <div className="card-title"><h2>Monthly budgets</h2><button className="btn btn-ghost btn-sm" onClick={() => setEdit("new")}><I.Plus size={16} /> Add</button></div>
      {cats.length === 0 ? <p className="muted">Set a monthly limit for a category to see how you're doing.</p> : (
        <div className="stack">
          <div className="row between small"><span className="bold">All budgets</span><span className="muted">{fmtMoney(totalS, { cents: false })} of {fmtMoney(totalB, { cents: false })}</span></div>
          <Progress value={totalS} max={totalB} label="All budgets" />
          <hr className="divider" />
          {cats.sort((a, b) => (state.budgets[b] ?? 0) - (state.budgets[a] ?? 0)).map((c) => {
            const spent = Math.max(0, byCategory[c] ?? 0), b = state.budgets[c]!;
            const left = b - spent;
            const ahead = isCur && spent > b * frac * 1.1 && spent <= b;
            return (
              <button key={c} className="list-item" onClick={() => setEdit(c)} style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
                <div className="row"><CatIcon id={c} size={32} /><span className="grow bold">{CAT[c].name}</span>
                  <span className="small"><b className="num">{fmtMoney(spent, { cents: false })}</b> <span className="muted">of {fmtMoney(b, { cents: false })}</span></span></div>
                <Progress value={spent} max={b} label={CAT[c].name + " budget"} />
                <span className={"small " + (left < 0 ? "neg bold" : "muted")}>{left < 0 ? `${fmtMoney(-left)} over` : `${fmtMoney(left)} left`}{ahead ? " · ahead of pace for this point in the month" : ""}</span>
              </button>
            );
          })}
        </div>
      )}
      {edit && <BudgetSheet category={edit === "new" ? undefined : edit} onClose={() => setEdit(null)} onSave={(c, v) => dispatch({ type: "setBudget", category: c, amount: v })} existing={state.budgets} />}
    </div>
  );
}

function BudgetSheet({ category, onClose, onSave, existing }: { category?: CategoryId; onClose: () => void; onSave: (c: CategoryId, v: number | null) => void; existing: Partial<Record<CategoryId, number>> }) {
  const first = SPENDING_CATEGORIES.find((c) => existing[c.id] === undefined)?.id ?? "groceries";
  const [cat, setCat] = useState<CategoryId>(category ?? first);
  const [amt, setAmt] = useState(centsToInput(existing[category ?? first]));
  const c = toCents(amt);
  return (
    <Sheet title={category ? `${CAT[category].name} budget` : "New budget"} onClose={onClose}>
      <div className="stack">
        {!category && <Field label="Category"><CategorySelect value={cat} onChange={(v) => { setCat(v); setAmt(centsToInput(existing[v])); }} includeIncome={false} /></Field>}
        <Field label="Monthly limit"><MoneyInput value={amt} onChange={setAmt} autoFocus /></Field>
        <button className="btn btn-primary" disabled={!c} onClick={() => { onSave(cat, c); onClose(); }}>Save budget</button>
        {category && <button className="btn btn-text" onClick={() => { onSave(cat, null); onClose(); }}>Remove budget</button>}
      </div>
    </Sheet>
  );
}
