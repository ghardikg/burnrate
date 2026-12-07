import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useApp } from "../store";
import { Icons as I, TxnRow, Tabs, Empty, CatIcon, Sheet } from "../ui";
import { CATEGORIES, CAT } from "../../shared/categories";
import type { CategoryId } from "../../shared/types";
import { fmtMoney, groupBy, monthKey, relDay, fmtDate, sum } from "../../shared/util";
import { AddTxnSheet } from "./Accounts";
import { questionList, answerQuestion, type Alert } from "../../shared/insights";
import { periodLabel } from "../../shared/recurring";
import { sortAccounts } from "./Home";
import { FeatureTip } from "../components/Tour";

type Tab = "all" | "review" | "insights";

export function Activity() {
  const { model: m } = useApp();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) ?? "all";
  const setTab = (t: Tab) => { const p = new URLSearchParams(params); if (t === "all") p.delete("tab"); else p.set("tab", t); setParams(p, { replace: true }); };
  return (
    <>
      <FeatureTip id="activity" />
      <div className="row between wrap"><h1>Activity</h1></div>
      <Tabs value={tab} onChange={setTab} options={[{ v: "all", label: "Transactions" }, { v: "review", label: `Review${m.review.length ? ` (${m.review.length})` : ""}` }, { v: "insights", label: "Insights" }]} />
      {tab === "all" && <TxnList />}
      {tab === "review" && <ReviewQueue />}
      {tab === "insights" && <Insights />}
    </>
  );
}

function TxnList() {
  const { state, model: m } = useApp();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [kind, setKind] = useState<"all" | "spend" | "income">("all");
  const account = params.get("account") ?? "";
  const category = (params.get("category") ?? "") as CategoryId | "";
  const month = params.get("month") ?? "";
  const [adding, setAdding] = useState(false);
  const [limit, setLimit] = useState(150);
  const setP = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };

  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return m.entries.filter((e) => {
      if (account && e.account.id !== account) return false;
      if (category && e.category !== category && !e.alloc.some((a) => a.category === category)) return false;
      if (month && monthKey(e.txn.date) !== month) return false;
      if (kind === "spend" && !(e.kind === "expense" || e.kind === "refund")) return false;
      if (kind === "income" && !(e.income > 0)) return false;
      if (qq && !(e.merchant.toLowerCase().includes(qq) || e.txn.rawName.toLowerCase().includes(qq) || (e.txn.note ?? "").toLowerCase().includes(qq) || CAT[e.category].name.toLowerCase().includes(qq) || String(Math.abs(e.txn.amount) / 100).includes(qq))) return false;
      return true;
    });
  }, [m.entries, q, kind, account, category, month]);
  const mk = month || monthKey(m.today);
  const inMonth = filtered.filter((e) => monthKey(e.txn.date) === mk);
  const spent = sum(inMonth.map((e) => (category ? sum(e.alloc.filter((a) => a.category === category).map((a) => a.amount)) : e.spend)));
  const moneyIn = sum(inMonth.map((e) => e.income));
  const days = groupBy(filtered.slice(0, limit), (e) => e.txn.date);
  const any = q || kind !== "all" || account || category || month;

  return (
    <>
      <div className="card stack">
        <div className="row">
          <div className="input-wrap grow">
            <input className="input" type="search" placeholder="Search merchants, notes, amounts" aria-label="Search transactions" value={q} onChange={(e) => setQ(e.target.value)} />
            <span className="peek" aria-hidden><I.Search size={18} /></span>
          </div>
          <button className="btn btn-primary" onClick={() => setAdding(true)} aria-label="Add transaction"><I.Plus size={18} /><span className="hide-sm">Add</span></button>
        </div>
        <div className="row wrap">
          <div className="chips" role="group" aria-label="Type">
            {(["all", "spend", "income"] as const).map((k) => <button key={k} className={"chip" + (kind === k ? " on" : "")} aria-pressed={kind === k} onClick={() => setKind(k)}>{k === "all" ? "All" : k === "spend" ? "Spending" : "Income"}</button>)}
          </div>
          <select className="input" style={{ width: "auto", minHeight: 40, padding: "6px 12px" }} aria-label="Account" value={account} onChange={(e) => setP("account", e.target.value)}>
            <option value="">All accounts</option>{sortAccounts(state.accounts).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <select className="input" style={{ width: "auto", minHeight: 40, padding: "6px 12px" }} aria-label="Category" value={category} onChange={(e) => setP("category", e.target.value)}>
            <option value="">All categories</option>{CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          {month && <span className="chip on">{fmtDate(month + "-01", { month: "long", year: "numeric" })} <button className="btn-text" style={{ padding: 0, background: "none", border: 0, color: "inherit", cursor: "pointer" }} aria-label="Clear month" onClick={() => setP("month", "")}><I.X size={14} /></button></span>}
          {any && <button className="btn btn-text btn-sm" onClick={() => { setQ(""); setKind("all"); setParams(new URLSearchParams(), { replace: true }); }}>Clear</button>}
        </div>
        <div className="row wrap small" style={{ gap: 18 }}>
          <span><span className="muted">Spent in {fmtDate(mk + "-01", { month: "long" })}:</span> <b className="num">{fmtMoney(spent)}</b></span>
          <span><span className="muted">Money in:</span> <b className="num pos">{fmtMoney(moneyIn)}</b></span>
          <span className="muted">{filtered.length} transactions</span>
        </div>
      </div>
      <div className="card">
        {filtered.length === 0 ? <Empty icon={<I.SearchX size={32} />} title="Nothing matches">{any && <p className="small">Try clearing a filter.</p>}</Empty> : (
          <div className="list">
            {Object.entries(days).map(([d, list]) => (
              <div key={d}>
                <div className="day-head"><span>{relDay(d, m.today)}</span><span className="num">{fmtMoney(-sum(list.map((e) => e.spend)))}</span></div>
                {list.map((e) => <TxnRow key={e.txn.id} e={e} />)}
              </div>
            ))}
            {filtered.length > limit && <button className="btn btn-ghost" style={{ marginTop: 12 }} onClick={() => setLimit(limit + 200)}>Show more</button>}
          </div>
        )}
      </div>
      {adding && <AddTxnSheet onClose={() => setAdding(false)} />}
    </>
  );
}

function ReviewQueue() {
  const { model: m, dispatch, toast } = useApp();
  if (!m.review.length) return <div className="card"><Empty icon={<I.PartyPopper size={34} className="pos" />} title="All caught up">Nothing needs your attention right now.</Empty></div>;
  return (
    <div className="stack">
      <p className="muted small">Things BurnRate isn't sure about. Your answers teach it for next time.</p>
      {m.review.map((r) => {
        const e = m.byId.get(r.txnIds[0]);
        return (
          <div key={r.key} className="card stack">
            <div className="row">
              {e && <CatIcon id={e.category} />}
              <div className="grow"><h3>{r.title}</h3><p className="small muted">{r.detail}</p></div>
            </div>
            <div className="list">{r.txnIds.map((id) => m.byId.get(id)).filter(Boolean).map((x) => <TxnRow key={x!.txn.id} e={x!} />)}</div>
            <div className="row wrap">
              {r.type === "category" && <>
                <button className="btn btn-good btn-sm" onClick={() => { dispatch({ type: "setReviewed", key: r.key, value: true }); toast("Thanks!", () => dispatch({ type: "setReviewed", key: r.key, value: false })); }}><I.Check size={16} /> Looks right</button>
                <Link className="btn btn-ghost btn-sm" to={`/activity/${r.txnIds[0]}`}>Change category</Link>
              </>}
              {r.type === "transfer" && <>
                <button className="btn btn-good btn-sm" onClick={() => { dispatch(r.txnIds.map((id) => ({ type: "updateTxn" as const, id, patch: { userTransfer: true } }))); toast("Marked as a transfer.", () => dispatch(r.txnIds.map((id) => ({ type: "updateTxn" as const, id, patch: { userTransfer: undefined } })))); }}>Yes, my own money</button>
                <button className="btn btn-ghost btn-sm" onClick={() => { dispatch({ type: "setReviewed", key: r.key, value: true }); }}>No, keep separate</button>
              </>}
              {r.type === "duplicate" && <>
                <button className="btn btn-good btn-sm" onClick={() => dispatch({ type: "setAlert", key: r.alertKey!, status: "both_valid" })}>Both are real</button>
                <button className="btn btn-ghost btn-sm" onClick={() => { dispatch({ type: "setAlert", key: r.alertKey!, status: "check" }); toast("Marked worth checking. Contact the merchant or your bank about the extra charge."); }}>Worth checking</button>
              </>}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const STATUS_LABEL: Record<string, string> = { reviewed: "Reviewed", expected: "Expected", check: "Worth checking", both_valid: "Both valid" };
function AlertCard({ a }: { a: Alert }) {
  const { dispatch, toast } = useApp();
  const set = (s: Alert["status"] | null) => { const prev = a.status ?? null; dispatch({ type: "setAlert", key: a.key, status: s ?? null }); if (s) toast(`Marked ${STATUS_LABEL[s].toLowerCase()}.`, () => dispatch({ type: "setAlert", key: a.key, status: prev })); };
  const icon = a.type === "duplicate" ? <I.Copy size={20} /> : a.type === "large" ? <I.ArrowUpRight size={20} /> : <I.TrendingUp size={20} />;
  return (
    <div className="card stack" style={{ opacity: a.status ? 0.75 : 1 }}>
      <div className="row">
        <span className="cat-icon" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}>{icon}</span>
        <div className="grow"><h3>{a.title}</h3><p className="small muted">{a.detail}</p></div>
        {a.status && <span className="badge good">{STATUS_LABEL[a.status]}</span>}
      </div>
      <div className="inset">
        <div className="label" style={{ marginBottom: 6 }}>{a.type === "duplicate" ? "The two charges" : "Your past amounts here"}</div>
        <div className="row wrap" style={{ gap: 8 }}>
          {a.evidence.map((ev, i) => (
            <Link key={i} to={ev.txnId ? `/activity/${ev.txnId}` : "#"} className="badge" style={{ fontSize: 12, padding: "4px 10px" }}>{fmtDate(ev.date)} · {fmtMoney(ev.amount)}</Link>
          ))}
          {a.type === "large" && <Link to={`/activity/${a.txnIds[0]}`} className="badge terra" style={{ fontSize: 12, padding: "4px 10px" }}>This one</Link>}
        </div>
      </div>
      <div className="row wrap">
        {a.status ? <button className="btn btn-ghost btn-sm" onClick={() => set(null)}><I.Undo2 size={16} /> Undo</button> : <>
          {a.type === "duplicate" ? <button className="btn btn-good btn-sm" onClick={() => set("both_valid")}>Both valid</button> : <button className="btn btn-good btn-sm" onClick={() => set("expected")}>Expected</button>}
          <button className="btn btn-ghost btn-sm" onClick={() => set("reviewed")}>Reviewed</button>
          <button className="btn btn-ghost btn-sm" onClick={() => set("check")}>Worth checking</button>
        </>}
        <button className="btn btn-text btn-sm" onClick={() => { dispatch({ type: "muteMerchant", key: a.mkey, muted: true }); toast(`Muted alerts for ${a.merchant}.`, () => dispatch({ type: "muteMerchant", key: a.mkey, muted: false })); }}><I.BellOff size={16} /> Mute {a.merchant}</button>
      </div>
    </div>
  );
}

function Insights() {
  const { state, model: m, dispatch } = useApp();
  const [qid, setQid] = useState<string | null>(null);
  const questions = useMemo(() => questionList(m.entries, m.today), [m.entries, m.today]);
  const ans = qid ? answerQuestion(qid, m.entries, m.series, m.today) : null;
  const open = m.alerts.filter((a) => !a.status), done = m.alerts.filter((a) => a.status);
  return (
    <div className="stack-l">
      <div className="card">
        <div className="card-title"><h2><I.MessageCircleQuestion size={20} /> Spending questions</h2></div>
        <div className="chips">{questions.map((q) => <button key={q.id} className={"chip" + (qid === q.id ? " on" : "")} onClick={() => setQid(q.id)}>{q.text}</button>)}</div>
        {ans && (
          <div className="inset" style={{ marginTop: 14 }}>
            <h3>{ans.headline}</h3>
            <p className="small muted" style={{ marginTop: 4 }}>{ans.detail}</p>
            {ans.txnIds.length > 0 && <div className="list" style={{ marginTop: 8 }}>{ans.txnIds.slice(0, 8).map((id) => m.byId.get(id)).filter(Boolean).map((e) => <TxnRow key={e!.txn.id} e={e!} />)}</div>}
          </div>
        )}
      </div>

      <div className="stack">
        <h2>Unusual charges <span className="small muted">last 60 days</span></h2>
        {open.length === 0 && <div className="card"><p className="muted">Nothing unusual right now.</p></div>}
        {open.map((a) => <AlertCard key={a.key} a={a} />)}
        {done.length > 0 && <details><summary className="small bold muted" style={{ cursor: "pointer" }}>{done.length} handled</summary><div className="stack" style={{ marginTop: 10 }}>{done.map((a) => <AlertCard key={a.key} a={a} />)}</div></details>}
        {state.mutedMerchants.length > 0 && <p className="small muted">Muted: {state.mutedMerchants.map((k) => <button key={k} className="btn btn-text btn-sm" onClick={() => dispatch({ type: "muteMerchant", key: k, muted: false })}>{k} ✕</button>)}</p>}
      </div>

      {m.changes.length > 0 && (
        <div className="card">
          <div className="card-title"><h2>Recurring charge changes</h2></div>
          <div className="list">{m.changes.map((c) => (
            <div key={c.key} className="list-item" style={{ cursor: "default" }}>
              <span className="cat-icon" style={{ background: c.to > c.from ? "var(--terra-soft)" : "var(--emerald-soft)", color: c.to > c.from ? "var(--terra)" : "var(--emerald)" }}>{c.to > c.from ? <I.TrendingUp size={18} /> : <I.TrendingDown size={18} />}</span>
              <div className="grow"><div className="bold">{c.name}</div><div className="small muted">{c.text}</div></div>
            </div>
          ))}</div>
        </div>
      )}

      <Subscriptions />
    </div>
  );
}

function Subscriptions() {
  const { model: m, dispatch } = useApp();
  const [sel, setSel] = useState<string | null>(null);
  const s = m.subs;
  const series = m.series.find((x) => x.key === sel);
  return (
    <div className="card">
      <div className="card-title"><h2>Subscriptions</h2><span className="bold num">{fmtMoney(s.monthly)}/mo · {fmtMoney(s.yearly, { cents: false })}/yr</span></div>
      {s.list.length === 0 ? <p className="muted">No subscriptions spotted yet.</p> : (
        <table className="tbl"><thead><tr><th>Name</th><th>Next</th><th className="r">Monthly</th><th className="r">Yearly</th></tr></thead><tbody>
          {s.list.map((x) => (
            <tr key={x.key} onClick={() => setSel(x.key)} style={{ cursor: "pointer" }}>
              <td><div className="row" style={{ gap: 8 }}><CatIcon id={x.category} size={28} /><span className="bold">{x.name}</span>{x.status === "detected" && <span className="badge">Spotted</span>}</div></td>
              <td className="muted">{fmtDate(x.nextDate)}</td><td className="r bold">{fmtMoney(x.monthly)}</td><td className="r muted">{fmtMoney(x.yearly)}</td>
            </tr>
          ))}
        </tbody></table>
      )}
      {series && (
        <Sheet title={series.name} onClose={() => setSel(null)}>
          <div className="stack">
            <p className="muted">{fmtMoney(series.amount)} {periodLabel(series.period)} · next on {fmtDate(series.nextDate)}</p>
            <div className="list">{series.history.slice(-6).reverse().map((h) => <div key={h.txnId} className="row between small"><span>{fmtDate(h.date, { month: "short", day: "numeric", year: "numeric" })}</span><b className="num">{fmtMoney(h.amount)}</b></div>)}</div>
            <div className="row wrap">
              {series.status !== "confirmed" && <button className="btn btn-good btn-sm" onClick={() => { dispatch({ type: "setRecurring", key: series.key, override: { status: "confirmed" } }); setSel(null); }}>Confirm</button>}
              <button className="btn btn-ghost btn-sm" onClick={() => { dispatch({ type: "setRecurring", key: series.key, override: { status: "dismissed" } }); setSel(null); }}>Not a subscription</button>
              <Link className="btn btn-text btn-sm" to="/plan?tab=calendar">Edit in calendar</Link>
            </div>
          </div>
        </Sheet>
      )}
    </div>
  );
}

export { CATEGORIES };
