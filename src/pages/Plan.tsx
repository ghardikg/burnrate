import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useApp } from "../store";
import { Icons as I, Tabs, Seg, Sheet, MoneyInput, toCents, centsToInput, Field, CatIcon, CategorySelect, Empty } from "../ui";
import { LineChart, Legend } from "../charts";
import { Budgets } from "./Spending";
import { runway, safeToSpend, shortfallRisk, scenarioActive, type Scenario } from "../../shared/planning";
import { periodLabel, type Series, type Upcoming } from "../../shared/recurring";
import { statementView } from "../../shared/credit";
import type { CategoryId, Period } from "../../shared/types";
import { addDays, addMonths, daysBetween, fmtDate, fmtMoney, monthKey, monthName, relDay, todayLocal, uid, weekday } from "../../shared/util";
import { FeatureTip } from "../components/Tour";
import { EstimateBasis, NoEstimate, useBasis } from "../components/Basis";

type Tab = "overview" | "calendar" | "whatif" | "risk" | "budgets" | "cards";

export function Plan() {
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) ?? "overview";
  const { model: m } = useApp();
  return (
    <>
      <FeatureTip id={`plan-${tab}`} />
      <h1>Plan</h1>
      <Tabs value={tab} onChange={(t) => setParams(t === "overview" ? {} : { tab: t }, { replace: true })} options={[
        { v: "overview", label: "Safe to spend" }, { v: "calendar", label: "Bills & income" }, { v: "whatif", label: "What if…" },
        { v: "risk", label: "Shortfall risk" }, { v: "budgets", label: "Budgets" }, { v: "cards", label: "Credit cards" },
      ]} />
      {tab === "overview" && <Overview />}
      {tab === "calendar" && <Calendar />}
      {tab === "whatif" && <WhatIf />}
      {tab === "risk" && <Risk />}
      {tab === "budgets" && <Budgets month={monthKey(m.today)} byCategory={m.month.totals.byCategory} />}
      {tab === "cards" && <Cards />}
    </>
  );
}

function SafeBreakdown({ s }: { s: ReturnType<typeof safeToSpend> }) {
  const { model: m } = useApp();
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="row between"><span className="muted bold">Spendable cash</span><span className="num bold">{fmtMoney(s.cash)}</span></div>
      {s.bills.map((b) => <div key={b.key} className="row between small"><span className="muted">− {b.name} <span className="faint">({b.overdue ? "expected, not seen yet" : relDay(b.date, m.today)})</span></span><span className="num">−{fmtMoney(b.amount)}</span></div>)}
      {s.bills.length === 0 && <div className="row between small"><span className="muted">− Bills before {s.payday ? "payday" : "then"}</span><span className="num">$0.00</span></div>}
      {s.otherIncome > 0 && <div className="row between small"><span className="muted">+ Other money coming in</span><span className="num pos">+{fmtMoney(s.otherIncome)}</span></div>}
      <div className="row between small"><span className="muted">− Safety buffer</span><span className="num">−{fmtMoney(s.buffer)}</span></div>
      <hr className="divider" />
      <div className="row between"><span className="bold">Safe to spend</span><span className={"num bold " + (s.amount < 0 ? "neg" : "pos")}>{fmtMoney(s.amount)}</span></div>
      <p className="small muted">Tightest point: <b>{fmtDate(s.tightestDate, { weekday: "short", month: "short", day: "numeric" })}</b>, when you'd have {fmtMoney(s.tightestBalance)} before your buffer.{s.assumed ? " " + s.assumed : ""}</p>
    </div>
  );
}

function Overview() {
  const { state, model: m, dispatch } = useApp();
  const basis = useBasis();
  const s = m.safe;
  const target = m.runwayTarget;
  const r = useMemo(() => runway(m.plan, target), [m.plan, target]);
  const step = Math.max(1, Math.floor(r.days.length / 60));
  const pts = r.days.filter((_, i) => i % step === 0 || i === r.days.length - 1);
  return (
    <div className="grid2">
      <div className="card stack">
        <div className="label">Safe to spend today</div>
        {!basis.hasBalance ? <NoEstimate /> : <>
        <div className={"big " + (s.amount < 0 ? "neg" : "pos")}>{s.amount < 0 ? "$0" : fmtMoney(s.amount, { cents: false })}</div>
        <p className="muted">{s.payday ? <>Until your next paycheck on <b>{fmtDate(s.payday.date, { weekday: "long", month: "short", day: "numeric" })}</b> ({fmtMoney(s.payday.amount, { cents: false })} from {s.payday.name}).</> : "No paycheck spotted, so this looks 30 days ahead."}</p>
        {s.amount > 0 && <div className="inset small">That's about <b>{fmtMoney(s.perDay, { cents: false })}/day</b> or <b>{fmtMoney(s.perWeek, { cents: false })}/week</b> for the next {s.daysLeft} days.</div>}
        <SafeBreakdown s={s} />
        <EstimateBasis />
        </>}
        <Link to="/settings#planning" className="small">Change your {fmtMoney(state.settings.bufferCents, { cents: false })} buffer</Link>
      </div>
      <div className="card stack">
        <div className="card-title" style={{ marginBottom: 0 }}><h2>Runway</h2>
          <label className="row small bold">Until <input type="date" className="input" style={{ minHeight: 36, padding: "4px 8px", width: "auto" }} value={target} min={addDays(m.today, 7)} onChange={(e) => e.target.value && dispatch({ type: "updateSettings", patch: { runwayTarget: e.target.value } })} /></label>
        </div>
        {r.runsOutOn ? <h3 className="neg">At your current pace, your cash runs out around {fmtDate(r.runsOutOn, { month: "long", day: "numeric" })}.</h3>
          : <h3 className="pos">Your cash lasts past {fmtDate(target, { month: "long", day: "numeric" })}, with about {fmtMoney(r.endBalance, { cents: false })} left.</h3>}
        {r.crunch && <div className="warnbox"><I.TriangleAlert size={18} /><span>Heads up: {r.crunch.cause}</span></div>}
        <LineChart ariaLabel="Projected spendable cash" labels={pts.map((d) => fmtDate(d.date))} series={[{ name: "Projected cash", color: "var(--terra)", values: pts.map((d) => d.balance) }]} refLine={{ value: state.settings.bufferCents, label: "Buffer" }} />
        <p className="small muted">Starts from {fmtMoney(m.plan.cash)} spendable cash, subtracts everyday spending at your recent pace of {fmtMoney(r.dailyPace)}/day ({m.plan.paceDays}-day average), and adds the bills and paychecks on your calendar.</p>
      </div>
    </div>
  );
}

// ---------- Calendar ----------
function Calendar() {
  const { model: m, dispatch } = useApp();
  const [month, setMonth] = useState(monthKey(m.today));
  const [edit, setEdit] = useState<{ series: Series; occ?: Upcoming } | null>(null);
  const [adding, setAdding] = useState(false);
  const from = month + "-01", to = addDays(addMonths(from, 1), -1);
  const events = useMemo(() => m.plan.events.filter((e) => e.date >= from && e.date <= to), [m, from, to]);
  const startPad = weekday(from);
  const days = Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i));
  const list = m.series.filter((s) => s.status !== "dismissed");
  const dismissed = m.series.filter((s) => s.status === "dismissed");
  return (
    <div className="grid2">
      <div className="card stack">
        <div className="row between">
          <button className="icon-btn" aria-label="Previous month" disabled={month <= monthKey(m.today)} onClick={() => setMonth(addMonths(from, -1).slice(0, 7))}><I.ChevronLeft size={18} /></button>
          <h2>{monthName(month)} {month.slice(0, 4)}</h2>
          <button className="icon-btn" aria-label="Next month" onClick={() => setMonth(addMonths(from, 1).slice(0, 7))}><I.ChevronRight size={18} /></button>
        </div>
        <div className="cal" role="grid" aria-label="Bills and income calendar">
          {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <div key={i} className="dow">{d}</div>)}
          {Array.from({ length: startPad }, (_, i) => <div key={"p" + i} />)}
          {days.map((d) => {
            const ev = events.filter((e) => e.date === d);
            return (
              <div key={d} className={"day" + (d === m.today ? " today" : "") + (d < m.today ? " out" : "")}>
                <span className="bold">{Number(d.slice(8))}</span>
                {ev.slice(0, 3).map((e) => <span key={e.key} className={"dot " + e.kind} title={`${e.name} ${fmtMoney(e.amount)}`}>{e.kind === "income" ? "+" : ""}{fmtMoney(e.amount, { cents: false })} {e.name}</span>)}
                {ev.length > 3 && <span className="tiny muted">+{ev.length - 3}</span>}
              </div>
            );
          })}
        </div>
        <div className="list">
          {events.length === 0 && <p className="small muted">Nothing scheduled this month.</p>}
          {events.map((e) => {
            const s = m.series.find((x) => x.key === e.seriesKey);
            return (
              <button key={e.key} className="list-item" onClick={() => s && setEdit({ series: s, occ: e })} disabled={!s}>
                <CatIcon id={e.kind === "income" ? "income" : e.category} size={34} />
                <div className="grow"><div className="bold ellipsis">{e.name}</div><div className="small muted">{e.overdue ? "Expected, not seen yet" : fmtDate(e.date, { weekday: "short", month: "short", day: "numeric" })}{e.source === "card" ? " · from your planned card payment" : ""}</div></div>
                <span className={"amt " + (e.kind === "income" ? "pos" : "")}>{e.kind === "income" ? "+" : "−"}{fmtMoney(e.amount)}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className="card stack">
        <div className="card-title" style={{ marginBottom: 0 }}><h2>Recurring</h2><button className="btn btn-ghost btn-sm" onClick={() => setAdding(true)}><I.Plus size={16} /> Add</button></div>
        <p className="small muted">Spotted automatically from your history. When the real payment arrives, it's matched to its entry here and not counted twice.</p>
        <div className="list">
          {list.map((s) => (
            <button key={s.key} className="list-item" onClick={() => setEdit({ series: s })}>
              <CatIcon id={s.kind === "income" ? "income" : s.category} size={34} />
              <div className="grow"><div className="bold ellipsis">{s.name}</div><div className="small muted">{periodLabel(s.period)} · next {fmtDate(s.nextDate)}</div></div>
              {s.status === "detected" ? <span className="badge warn">Spotted</span> : <span className="badge good">Confirmed</span>}
              <span className={"amt " + (s.kind === "income" ? "pos" : "")}>{fmtMoney(s.amount)}</span>
            </button>
          ))}
          {!list.length && <Empty title="Nothing spotted yet">BurnRate needs a couple of months of history to spot bills and paychecks.</Empty>}
        </div>
        {dismissed.length > 0 && <details><summary className="small bold muted" style={{ cursor: "pointer" }}>{dismissed.length} dismissed</summary>
          {dismissed.map((s) => <div key={s.key} className="row between small" style={{ padding: "6px 0" }}><span>{s.name}</span><button className="btn btn-text btn-sm" onClick={() => dispatch({ type: "setRecurring", key: s.key, override: { status: "detected" } })}>Restore</button></div>)}
        </details>}
      </div>
      {edit && <SeriesSheet series={edit.series} occ={edit.occ} onClose={() => setEdit(null)} />}
      {adding && <AddRecurringSheet onClose={() => setAdding(false)} />}
    </div>
  );
}

function SeriesSheet({ series: s, occ, onClose }: { series: Series; occ?: Upcoming; onClose: () => void }) {
  const { state, dispatch, toast } = useApp();
  const ov = state.recurring[s.key] ?? {};
  const [name, setName] = useState(s.name);
  const [amt, setAmt] = useState(centsToInput(occ?.amount ?? s.amount));
  const [scope, setScope] = useState<"once" | "always">(occ ? "once" : "always");
  const c = toCents(amt);
  const occDate = occ && !occ.overdue ? occ.date : occ?.key.split("@")[1];
  const save = () => {
    if (c === null) return;
    if (scope === "once" && occDate) dispatch({ type: "setRecurring", key: s.key, override: { name, status: "confirmed", once: { ...(ov.once ?? {}), [occDate]: c } } });
    else dispatch({ type: "setRecurring", key: s.key, override: { name, status: "confirmed", amount: c } });
    toast(scope === "once" ? "Changed just this one." : "Saved as a lasting change.");
    onClose();
  };
  return (
    <Sheet title={s.name} onClose={onClose}>
      <div className="stack">
        <p className="small muted">{s.kind === "income" ? "Paycheck / income" : s.isSubscription ? "Subscription" : "Bill"} · {periodLabel(s.period)} · last {s.history.length ? fmtDate(s.lastDate) : "—"}</p>
        {s.history.length > 0 && <div className="inset small">Recent: {s.history.slice(-4).map((h) => `${fmtDate(h.date)} ${fmtMoney(h.amount)}`).join(" · ")}</div>}
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={occDate ? `Amount on ${fmtDate(occDate)}` : "Amount"}><MoneyInput value={amt} onChange={setAmt} /></Field>
        {occDate && <Seg label="Is this change" value={scope} onChange={setScope} options={[{ v: "once", label: "Just this once" }, { v: "always", label: "A lasting change" }]} />}
        <button className="btn btn-primary" disabled={c === null} onClick={save}>{s.status === "detected" ? "Confirm" : "Save"}</button>
        <div className="row wrap">
          {occDate && <button className="btn btn-ghost btn-sm" onClick={() => { dispatch({ type: "setRecurring", key: s.key, override: { skip: [...(ov.skip ?? []), occDate] } }); toast(`Skipped ${fmtDate(occDate)}.`, () => dispatch({ type: "setRecurring", key: s.key, override: { skip: ov.skip ?? [] } })); onClose(); }}>Skip this one</button>}
          {s.manual ? <button className="btn btn-text btn-sm" onClick={() => { dispatch({ type: "deleteManualRecurring", id: s.mkey }); onClose(); }}>Delete</button>
            : <button className="btn btn-text btn-sm" onClick={() => { dispatch({ type: "setRecurring", key: s.key, override: { status: "dismissed" } }); toast("Dismissed.", () => dispatch({ type: "setRecurring", key: s.key, override: { status: ov.status ?? "detected" } })); onClose(); }}>Not recurring — dismiss</button>}
          {(ov.amount !== undefined || ov.once || ov.skip) && <button className="btn btn-text btn-sm" onClick={() => { dispatch({ type: "setRecurring", key: s.key, override: null }); onClose(); }}>Reset changes</button>}
        </div>
      </div>
    </Sheet>
  );
}

function AddRecurringSheet({ onClose }: { onClose: () => void }) {
  const { dispatch, model: m } = useApp();
  const [kind, setKind] = useState<"bill" | "income">("bill");
  const [name, setName] = useState("");
  const [amt, setAmt] = useState("");
  const [period, setPeriod] = useState<Period>("monthly");
  const [date, setDate] = useState(addDays(m.today, 1));
  const [cat, setCat] = useState<CategoryId>("bills");
  const c = toCents(amt);
  return (
    <Sheet title="Add a bill or paycheck" onClose={onClose}>
      <div className="stack">
        <Seg label="Type" value={kind} onChange={(k) => { setKind(k); setCat(k === "income" ? "income" : "bills"); }} options={[{ v: "bill", label: "Bill" }, { v: "income", label: "Paycheck / income" }]} />
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "bill" ? "e.g. Rent" : "e.g. Campus job"} /></Field>
        <Field label="Amount"><MoneyInput value={amt} onChange={setAmt} /></Field>
        <div className="grid3" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <Field label="How often"><select className="input" value={period} onChange={(e) => setPeriod(e.target.value as Period)}><option value="weekly">Weekly</option><option value="biweekly">Every 2 weeks</option><option value="monthly">Monthly</option><option value="yearly">Yearly</option></select></Field>
          <Field label="Next date"><input className="input" type="date" value={date} min={m.today} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
        {kind === "bill" && <Field label="Category"><CategorySelect value={cat} onChange={setCat} includeIncome={false} /></Field>}
        <button className="btn btn-primary" disabled={!c || !name.trim()} onClick={() => { dispatch({ type: "addManualRecurring", item: { id: uid("mr_"), name: name.trim(), kind, amount: c!, period, nextDate: date, category: cat } }); onClose(); }}>Add</button>
      </div>
    </Sheet>
  );
}

// ---------- What if ----------
function ScenarioForm({ value, onChange }: { value: Scenario; onChange: (s: Scenario) => void }) {
  const { model: m } = useApp();
  const [type, setType] = useState<"purchase" | "late" | "missed" | "bill">(value.paycheckMissed ? "missed" : value.paycheckDelayDays ? "late" : value.billChange ? "bill" : "purchase");
  const [amt, setAmt] = useState(centsToInput(value.purchase?.amount) || "200.00");
  const [date, setDate] = useState(value.purchase?.date ?? m.today);
  const [days, setDays] = useState(value.paycheckDelayDays ?? 5);
  const bills = m.series.filter((s) => s.kind === "bill" && s.status !== "dismissed");
  const [billKey, setBillKey] = useState(value.billChange?.seriesKey ?? bills[0]?.key ?? "");
  const [billAmt, setBillAmt] = useState(centsToInput(value.billChange?.amount ?? bills.find((b) => b.key === billKey)?.amount));
  const apply = (t = type, o: Partial<{ amt: string; date: string; days: number; billKey: string; billAmt: string }> = {}) => {
    const v = { amt, date, days, billKey, billAmt, ...o };
    if (t === "purchase") onChange({ purchase: { amount: toCents(v.amt) ?? 0, date: v.date } });
    if (t === "late") onChange({ paycheckDelayDays: v.days });
    if (t === "missed") onChange({ paycheckMissed: true });
    if (t === "bill") onChange(v.billKey ? { billChange: { seriesKey: v.billKey, amount: toCents(v.billAmt) ?? 0 } } : {});
  };
  return (
    <div className="stack">
      <div className="chips">
        {([["purchase", "Big purchase"], ["late", "Paycheck is late"], ["missed", "Paycheck missed"], ["bill", "A bill goes up"]] as const).map(([k, l]) => <button key={k} className={"chip" + (type === k ? " on" : "")} onClick={() => { setType(k); apply(k); }}>{l}</button>)}
      </div>
      {type === "purchase" && <div className="grid3" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <Field label="Amount"><MoneyInput value={amt} onChange={(v) => { setAmt(v); apply("purchase", { amt: v }); }} /></Field>
        <Field label="When"><input type="date" className="input" value={date} min={m.today} onChange={(e) => { setDate(e.target.value); apply("purchase", { date: e.target.value }); }} /></Field>
      </div>}
      {type === "late" && <Field label={`Late by ${days} days`}><input type="range" min={1} max={14} value={days} onChange={(e) => { setDays(Number(e.target.value)); apply("late", { days: Number(e.target.value) }); }} /></Field>}
      {type === "missed" && <p className="small muted">Your next paycheck{m.safe.payday ? ` (${fmtMoney(m.safe.payday.amount)} on ${fmtDate(m.safe.payday.date)})` : ""} doesn't come at all.</p>}
      {type === "bill" && (bills.length ? <div className="grid3" style={{ gridTemplateColumns: "1fr 1fr" }}>
        <Field label="Bill"><select className="input" value={billKey} onChange={(e) => { const b = bills.find((x) => x.key === e.target.value); setBillKey(e.target.value); setBillAmt(centsToInput(b?.amount)); apply("bill", { billKey: e.target.value, billAmt: centsToInput(b?.amount) }); }}>{bills.map((b) => <option key={b.key} value={b.key}>{b.name} ({fmtMoney(b.amount)})</option>)}</select></Field>
        <Field label="New amount"><MoneyInput value={billAmt} onChange={(v) => { setBillAmt(v); apply("bill", { billAmt: v }); }} /></Field>
      </div> : <p className="small muted">No bills spotted yet.</p>)}
    </div>
  );
}

function WhatIf() {
  const { model: m } = useApp();
  const [sc, setSc] = useState<Scenario>({ purchase: { amount: 20000, date: m.today } });
  const target = m.runwayTarget;
  const before = m.safe, after = useMemo(() => safeToSpend(m.plan, sc), [m.plan, sc]);
  const rb = useMemo(() => runway(m.plan, target), [m.plan, target]);
  const ra = useMemo(() => runway(m.plan, target, sc), [m.plan, target, sc]);
  const Row = ({ label, a, b, fmt = (v: number) => fmtMoney(v, { cents: false }) }: { label: string; a: number; b: number; fmt?: (v: number) => string }) => (
    <div className="row between"><span className="muted bold">{label}</span><span className="num"><span className="faint">{fmt(a)}</span> → <b className={b < a ? "neg" : b > a ? "pos" : ""}>{fmt(b)}</b></span></div>
  );
  return (
    <div className="grid2">
      <div className="card stack">
        <h2>Try a what-if</h2>
        <p className="small muted">Nothing here changes your real data.</p>
        <ScenarioForm value={sc} onChange={setSc} />
      </div>
      <div className="card stack">
        <h2>Before → after</h2>
        {!scenarioActive(sc) ? <p className="muted">Pick a scenario.</p> : <>
          <Row label="Safe to spend" a={before.amount} b={after.amount} />
          <Row label="Lowest balance" a={rb.lowest.balance} b={ra.lowest.balance} />
          <Row label={`Left on ${fmtDate(target)}`} a={rb.endBalance} b={ra.endBalance} />
          {ra.runsOutOn && !rb.runsOutOn && <div className="warnbox"><I.TriangleAlert size={18} />You'd run out of cash around {fmtDate(ra.runsOutOn)}.</div>}
          {ra.crunch && (!rb.crunch || ra.crunch.date < rb.crunch.date) && <div className="warnbox"><I.TriangleAlert size={18} />{ra.crunch.cause}</div>}
          {after.amount >= 0 && sc.purchase?.amount ? <div className="notice">You can afford it and still keep your buffer. You'd have {fmtMoney(after.amount, { cents: false })} left to spend until payday.</div> : null}
          {after.amount < 0 && <div className="error">This would put you {fmtMoney(-after.amount)} under your buffer before {after.payday ? "payday" : "the next 30 days are up"}.</div>}
          <LineChart ariaLabel="Projected cash before and after the scenario" labels={rb.days.map((d) => fmtDate(d.date))}
            series={[{ name: "Before", color: "var(--ink-3)", values: rb.days.map((d) => d.balance), dashed: true, width: 2 }, { name: "After", color: "var(--terra)", values: ra.days.map((d) => d.balance) }]} refLine={{ value: m.plan.buffer, label: "Buffer" }} />
          <Legend items={[{ label: "After", color: "var(--terra)", kind: "line" }, { label: "Before", color: "var(--ink-3)", kind: "dash" }]} />
        </>}
      </div>
    </div>
  );
}

// ---------- Risk ----------
function Risk() {
  const { model: m } = useApp();
  const [h, setH] = useState<"payday" | "30" | "semester">("payday");
  const [useSc, setUseSc] = useState(false);
  const [sc, setSc] = useState<Scenario>({ paycheckDelayDays: 5 });
  const end = h === "payday" ? m.safe.horizonEnd : h === "30" ? addDays(m.today, 30) : m.runwayTarget;
  const owed = m.friends.people.map((p) => p.owed);
  const r = useMemo(() => shortfallRisk(m.entries, m.plan, end, owed, useSc ? sc : undefined), [m.entries, m.plan, end, owed.join(","), useSc, sc]); // eslint-disable-line
  const base = useMemo(() => (useSc ? shortfallRisk(m.entries, m.plan, end, owed) : null), [m.entries, m.plan, end, owed.join(","), useSc]); // eslint-disable-line
  const horizonLabel = h === "payday" ? (m.safe.payday ? `before your next payday (${fmtDate(m.safe.payday.date)})` : "in the next 30 days") : h === "30" ? "in the next 30 days" : `by ${fmtDate(m.runwayTarget, { month: "long", day: "numeric" })}`;
  return (
    <div className="grid2">
      <div className="card stack">
        <h2>Cash shortfall risk</h2>
        <Seg label="Time frame" value={h} onChange={setH} options={[{ v: "payday", label: "Next payday" }, { v: "30", label: "30 days" }, { v: "semester", label: "End of semester" }]} />
        {!r.ok ? <div className="warnbox"><I.Info size={18} /><span>{r.reason} BurnRate shows a percentage once it has enough history to be meaningful.</span></div> : <>
          <div>
            <div className={"big " + (r.probability >= 0.25 ? "neg" : r.probability >= 0.1 ? "" : "pos")}>{Math.round(r.probability * 100)}%</div>
            <p style={{ marginTop: 6 }}>of 1,000 simulated scenarios dip below your {fmtMoney(r.buffer, { cents: false })} buffer {horizonLabel}.</p>
            {base && base.ok && <p className="small muted">Without the what-if: {Math.round(base.probability * 100)}%.</p>}
          </div>
          <div className="kpis">
            <div className="kpi"><div className="label">Lowest balance (typical)</div><div className="v">{fmtMoney(r.lowest.balance, { cents: false })}</div><div className="tiny muted">{fmtDate(r.lowest.date)}</div></div>
            <div className="kpi"><div className="label">Riskiest day</div><div className="v">{r.riskiestDay ? fmtDate(r.riskiestDay.date) : "None"}</div>{r.riskiestDay && <div className="tiny muted">{Math.round(r.riskiestDay.share * 100)}% of scenarios below buffer</div>}</div>
          </div>
          <p className="small muted">Based on {r.weeksOfHistory} weeks of your everyday spending, your scheduled bills, and paychecks and friends' repayments that might be late or not come. It's a rough guide, not a prediction.</p>
        </>}
        <label className="row bold small"><input type="checkbox" checked={useSc} onChange={(e) => setUseSc(e.target.checked)} /> Add a what-if</label>
        {useSc && <ScenarioForm value={sc} onChange={setSc} />}
      </div>
      <div className="card stack">
        <h2>Range of outcomes</h2>
        {r.ok ? <>
          <LineChart ariaLabel="Simulated spendable cash range" labels={r.bands.map((b) => fmtDate(b.date))} band={{ name: "Middle 80%", color: "var(--terra)", lo: r.bands.map((b) => b.p10), hi: r.bands.map((b) => b.p90) }}
            series={[{ name: "Typical", color: "var(--terra)", values: r.bands.map((b) => b.p50) }]} refLine={{ value: r.buffer, label: "Buffer" }} />
          <Legend items={[{ label: "Typical (median)", color: "var(--terra)", kind: "line" }, { label: "8 in 10 scenarios fall in the shaded range", color: "color-mix(in srgb, var(--terra) 25%, transparent)" }, { label: "Buffer", color: "var(--amber)", kind: "dash" }]} />
        </> : <p className="muted">Not enough history yet.</p>}
      </div>
    </div>
  );
}

// ---------- Cards list ----------
function Cards() {
  const { state, model: m } = useApp();
  const cards = state.accounts.filter((a) => a.type === "credit" && !a.closed);
  if (!cards.length) return <div className="card"><Empty icon={<I.CreditCard size={32} />} title="No credit cards">Connect or add a credit card to see statements and a payoff plan.</Empty></div>;
  return (
    <div className="grid3">
      {cards.map((a) => {
        const v = statementView(a, m.entries, m.balances.byId[a.id] ?? 0);
        return (
          <Link key={a.id} to={`/plan/card/${a.id}`} className="card click stack">
            <div className="row between"><h3>{a.name}</h3><I.ChevronRight size={18} /></div>
            <div className="mid">{fmtMoney(v.currentBalance.value)}</div>
            <div className="small muted">{v.dueDate ? `Due ${fmtDate(v.dueDate.value)}` : "Due date not known"} · {v.leftOnStatement !== undefined ? `${fmtMoney(v.leftOnStatement)} left on statement` : "statement not known"}</div>
            {a.plannedPayment && <span className="badge good" style={{ alignSelf: "flex-start" }}>Planned {fmtMoney(a.plannedPayment)}/mo</span>}
          </Link>
        );
      })}
    </div>
  );
}
