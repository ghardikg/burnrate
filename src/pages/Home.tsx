import { useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useApp } from "../store";
import { Icons as I, Money, Progress, TxnRow, CatIcon, Empty } from "../ui";
import { CAT } from "../../shared/categories";
import { isDebt } from "../../shared/engine";
import { statementView } from "../../shared/credit";
import type { Account, AccountType } from "../../shared/types";
import { fmtMoney, fmtDate, monthName, monthKey, relDay, sum, daysBetween, prevMonthKey } from "../../shared/util";
import { AddAccountSheet } from "./Accounts";
import { EstimateBasis, NoEstimate, useBasis } from "../components/Basis";

export const TYPE_ORDER: AccountType[] = ["checking", "cash", "savings", "credit", "investment", "loan"];
export const TYPE_STYLE: Record<AccountType, { bg: string; label: string }> = {
  checking: { bg: "linear-gradient(140deg,#E2725B,#C65D3B 60%,#A04A30)", label: "Checking" },
  cash: { bg: "linear-gradient(140deg,#5FA463,#3E8E5A)", label: "Cash" },
  savings: { bg: "linear-gradient(140deg,#1FB386,#04966A 60%,#03724F)", label: "Savings" },
  credit: { bg: "linear-gradient(140deg,#3B3A4F,#23222F)", label: "Credit card" },
  investment: { bg: "linear-gradient(140deg,#5B6FD6,#3F4DB0)", label: "Investments" },
  loan: { bg: "linear-gradient(140deg,#9C7A5B,#7A5B41)", label: "Loan" },
};
const GROUP: Record<AccountType, string> = { checking: "Cash", cash: "Cash", savings: "Savings", credit: "Credit cards", investment: "Investments", loan: "Loans" };

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return "Up late";
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

export function sortAccounts(list: Account[]): Account[] {
  return list.filter((a) => !a.closed).sort((a, b) => TYPE_ORDER.indexOf(a.type) - TYPE_ORDER.indexOf(b.type) || a.name.localeCompare(b.name));
}

export function Home() {
  const basis = useBasis();
  const { state, model: m, mode } = useApp();
  const nav = useNavigate();
  const accounts = useMemo(() => sortAccounts(state.accounts), [state.accounts]);
  const [sel, setSel] = useState<string>(() => {
    const d = state.settings.defaultCard;
    return d && state.accounts.some((a) => a.id === d && !a.closed) ? d : "all";
  });
  const [adding, setAdding] = useState(false);
  const b = m.balances;
  const mk = monthKey(m.today);
  const spent = m.month.totals.spend, last = m.month.lastSamePoint.spend;
  const diff = spent - last;

  // Cards move with the arrow buttons (or ← → keys) and loop around at either end.
  const ids = ["all", ...accounts.map((a) => a.id), "add"];
  const n = ids.length;
  const idx = Math.max(0, ids.indexOf(sel));
  const go = (i: number) => setSel(ids[((i % n) + n) % n]);
  const select = (id: string) => setSel(id);
  /** Where card i sits relative to the selected one: 0 = centre, -1 = left, 1 = right… (wrapping round). */
  const offset = (i: number) => { let d = (((i - idx) % n) + n) % n; if (d > n / 2) d -= n; return d; };
  const place = (i: number): React.CSSProperties => {
    const d = offset(i), a = Math.abs(d);
    return {
      transform: `translateX(calc(-50% + ${d} * var(--card-step))) perspective(900px) rotateY(${-d * 22}deg) rotate(${d * 3}deg) scale(${a ? 0.86 : 1})`,
      opacity: a === 0 ? 1 : a === 1 ? 0.45 : 0,
      zIndex: 10 - a,
      pointerEvents: a > 1 ? "none" : undefined,
    };
  };
  const selected = accounts.find((a) => a.id === sel);
  const entries = selected ? m.entries.filter((e) => e.account.id === selected.id) : m.entries;

  if (!state.accounts.length && mode === "user") {
    return (
      <>
        <h1>{greeting()} 👋</h1>
        <div className="card">
          <Empty icon={<span className="logo-flame" style={{ width: 56, height: 56 }}><I.Landmark size={28} /></span>} title="Add your first account">
            <p className="small">Connect a bank, add cash by hand or import a CSV from your bank.</p>
            <button className="btn btn-primary" onClick={() => setAdding(true)}><I.Plus size={18} /> Add account</button>
          </Empty>
        </div>
        {adding && <AddAccountSheet onClose={() => setAdding(false)} />}
      </>
    );
  }

  return (
    <>
      <div className="row between wrap">
        <div>
          <h1>{greeting()}</h1>
          <p className="muted">{new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</p>
        </div>
        {m.review.length > 0 && (
          <Link to="/activity?tab=review" className="btn btn-ghost btn-sm"><I.Inbox size={16} /> {m.review.length} to review</Link>
        )}
      </div>

      {/* account cards */}
      <section aria-label="Accounts">
        <div className="carousel" onKeyDown={(e) => { if (e.key === "ArrowRight") { e.preventDefault(); go(idx + 1); } if (e.key === "ArrowLeft") { e.preventDefault(); go(idx - 1); } }}>
          <button className={"acard" + (sel === "all" ? " sel" : "")} style={{ background: "linear-gradient(140deg,#2B1D16,#5A3324)", ...place(0) }} onClick={() => select("all")} aria-pressed={sel === "all"} tabIndex={sel === "all" ? 0 : -1}>
            <div className="row between"><span className="bold">All accounts</span><I.Layers size={20} /></div>
            <div><div className="meta">Net worth</div><div className="bal">{fmtMoney(b.netWorth)}</div></div>
            <div className="meta row between"><span>Own {fmtMoney(b.assets, { cents: false })}</span><span>Owe {fmtMoney(b.debts, { cents: false })}</span></div>
          </button>
          {accounts.map((a, i) => (
            <button key={a.id} className={"acard" + (sel === a.id ? " sel" : "")} style={{ background: TYPE_STYLE[a.type].bg, ...place(i + 1) }} onClick={() => select(a.id)} aria-pressed={sel === a.id} tabIndex={sel === a.id ? 0 : -1}>
              <div className="row between"><span className="bold ellipsis">{a.name}</span><span className="meta">{a.mask ? `•••• ${a.mask}` : TYPE_STYLE[a.type].label}</span></div>
              <div><div className="meta">{isDebt(a) ? "Balance owed" : a.type === "investment" ? "Value" : "Balance"}</div><div className="bal">{fmtMoney(b.byId[a.id] ?? 0)}</div></div>
              <div className="meta row between"><span>{TYPE_STYLE[a.type].label}{a.institution ? ` · ${a.institution}` : ""}</span>{a.spendable && <span>Spendable</span>}</div>
            </button>
          ))}
          <button className={"acard add" + (sel === "add" ? " sel" : "")} style={place(n - 1)} onClick={() => { if (sel === "add") setAdding(true); else select("add"); }} tabIndex={sel === "add" ? 0 : -1}><I.CirclePlus size={30} /><span className="bold">Add account</span></button>
        </div>
        <div className="car-nav">
          <button className="arrow-btn" onClick={() => go(idx - 1)} aria-label="Previous card"><I.ChevronLeft size={22} /></button>
          <div className="dots" aria-hidden>{ids.map((id) => <i key={id} className={sel === id ? "on" : ""} />)}</div>
          <span className="sr-only" aria-live="polite">Card {idx + 1} of {ids.length}</span>
          <button className="arrow-btn" onClick={() => go(idx + 1)} aria-label="Next card"><I.ChevronRight size={22} /></button>
        </div>
      </section>

      <div className="grid2">
        <div className="stack-l">
          <AccountDetail account={selected} />
          {/* recent */}
          <div className="card">
            <div className="card-title"><h2>{selected ? "Recent on " + selected.name : "Latest transactions"}</h2><Link to={selected ? `/activity?account=${selected.id}` : "/activity"} className="small">See all</Link></div>
            <div className="list">{entries.slice(0, 6).map((e) => <TxnRow key={e.txn.id} e={e} />)}</div>
            {!entries.length && <p className="muted small">No transactions yet.</p>}
          </div>
        </div>

        <div className="stack-l">
          {/* spent this month */}
          <button className="card click" onClick={() => nav("/spending")}>
            <div className="card-title"><h2>Spent in {monthName(mk)}</h2><I.ChevronRight size={20} className="faint" /></div>
            <div className="row between" style={{ alignItems: "flex-end" }}>
              <div className="big">{fmtMoney(spent, { cents: false })}</div>
              {Math.abs(diff) >= 100 && <span className={"badge " + (diff > 0 ? "terra" : "good")}>{diff > 0 ? <I.TrendingUp size={14} /> : <I.TrendingDown size={14} />}{fmtMoney(Math.abs(diff), { cents: false })} {diff > 0 ? "more" : "less"}</span>}
            </div>
            <p className="small muted" style={{ margin: "6px 0 14px" }}>vs {fmtMoney(last, { cents: false })} by day {m.month.daysElapsed} in {monthName(prevMonthKey(mk))}</p>
            {m.month.budgetTotal > 0 ? (
              <div className="stack" style={{ gap: 6 }}>
                <div className="row between small"><span className="bold">Budget</span><span className="muted">{fmtMoney(m.month.budgetSpent, { cents: false })} of {fmtMoney(m.month.budgetTotal, { cents: false })}</span></div>
                <Progress value={m.month.budgetSpent} max={m.month.budgetTotal} label="Budget used" />
              </div>
            ) : <p className="small muted">No budgets yet. Set them on the Spending page.</p>}
            <div className="row" style={{ marginTop: 14, gap: 8, flexWrap: "wrap" }}>
              {m.month.top.slice(0, 3).map((t) => (
                <span key={t.category} className="badge" style={{ padding: "4px 10px 4px 4px", gap: 6 }}><CatIcon id={t.category} size={22} />{CAT[t.category].name} {fmtMoney(t.amount, { cents: false })}</span>
              ))}
            </div>
          </button>

          {/* money left */}
          <div className="card">
            <Link to="/plan" className="card-title" style={{ textDecoration: "none", color: "inherit" }}><h2>Money left</h2><I.ChevronRight size={20} className="faint" /></Link>
            {!basis.hasBalance ? <NoEstimate /> : <>
              <div className="label">Safe to spend {m.safe.payday ? `until payday, ${fmtDate(m.safe.payday.date, { weekday: "short", month: "short", day: "numeric" })}` : "for the next 30 days"}</div>
              <div className={"big " + (m.safe.amount < 0 ? "neg" : "pos")}>{m.safe.amount < 0 ? "$0" : fmtMoney(m.safe.amount, { cents: false })}</div>
              {m.safe.amount < 0 ? <p className="small neg bold">You're {fmtMoney(-m.safe.amount)} short of your buffer before payday.</p> : (
                <p className="small muted">About <b>{fmtMoney(m.safe.perWeek, { cents: false })}/week</b> ({fmtMoney(m.safe.perDay, { cents: false })}/day). Your pace lately: {fmtMoney(m.plan.dailyPace * 7, { cents: false })}/week.</p>
              )}
              <EstimateBasis compact />
            </>}
          </div>

          {/* coming up */}
          <div className="card">
            <div className="card-title"><h2>Coming up</h2><Link to="/plan?tab=calendar" className="small">Calendar</Link></div>
            {m.next14.length === 0 ? <p className="muted small">Nothing in the next two weeks. Bills and paychecks show up here once BurnRate spots them.</p> : (
              <div className="list">
                {m.next14.slice(0, 6).map((u) => (
                  <div key={u.key} className="list-item" style={{ cursor: "default" }}>
                    <CatIcon id={u.kind === "income" ? "income" : u.category} size={36} />
                    <div className="grow"><div className="bold ellipsis">{u.name}</div><div className="small muted">{u.overdue ? "Expected, not seen yet" : relDay(u.date, m.today)}{u.status === "detected" && " · spotted"}</div></div>
                    <div className={"amt " + (u.kind === "income" ? "pos" : "")}>{u.kind === "income" ? "+" : "−"}{fmtMoney(u.amount)}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="tiles">
            <Link to="/activity?tab=insights" className="card click tight">
              <div className="label">Subscriptions</div>
              <div className="mid">{fmtMoney(m.subs.monthly)}<span className="small muted">/mo</span></div>
              <div className="small muted">{m.subs.list.length} active · {fmtMoney(m.subs.yearly, { cents: false })}/yr</div>
            </Link>
            <Link to="/split" className="card click tight">
              <div className="label">Friends owe you</div>
              <div className="mid pos">{fmtMoney(m.friends.total)}</div>
              <div className="small muted">{m.friends.people.filter((p) => p.owed > 0).length} people</div>
            </Link>
          </div>
        </div>
      </div>
      {adding && <AddAccountSheet onClose={() => setAdding(false)} />}
    </>
  );
}

function AccountDetail({ account }: { account?: Account }) {
  const { model: m, state } = useApp();
  const b = m.balances;
  if (!account) {
    const groups = new Map<string, number>();
    for (const a of sortAccounts(state.accounts)) groups.set(GROUP[a.type], (groups.get(GROUP[a.type]) ?? 0) + (b.byId[a.id] ?? 0) * (isDebt(a) ? -1 : 1));
    return (
      <div className="card">
        <div className="card-title"><h2>Overview</h2><span className="small muted">Spendable cash {fmtMoney(b.spendableCash)}</span></div>
        <div className="kpis">
          {[...groups].map(([g, v]) => <div className="kpi" key={g}><div className="label">{g}</div><div className={"v " + (v < 0 ? "neg" : "")}>{fmtMoney(v, { cents: false })}</div></div>)}
        </div>
      </div>
    );
  }
  const bal = b.byId[account.id] ?? 0;
  if (account.type === "credit") {
    const v = statementView(account, m.entries, bal);
    const due = v.dueDate?.value;
    return (
      <Link to={`/plan/card/${account.id}`} className="card click">
        <div className="card-title"><h2>{account.name}</h2><I.ChevronRight size={20} className="faint" /></div>
        <div className="kpis">
          <div className="kpi"><div className="label">Available credit</div><div className="v">{v.available !== undefined ? fmtMoney(v.available, { cents: false }) : "Not known"}</div></div>
          <div className="kpi"><div className="label">Due date</div><div className="v">{due ? fmtDate(due) : "Not known"}</div>{due && <div className="tiny muted">{daysBetween(m.today, due) >= 0 ? `in ${daysBetween(m.today, due)} days` : "past"}</div>}</div>
          <div className="kpi"><div className="label">Minimum</div><div className="v">{v.minimumPayment ? fmtMoney(v.minimumPayment.value) : "Not known"}</div></div>
          <div className="kpi"><div className="label">Left on statement</div><div className="v">{v.leftOnStatement !== undefined ? fmtMoney(v.leftOnStatement) : "Not known"}</div></div>
        </div>
      </Link>
    );
  }
  const mk = monthKey(m.today);
  const mine = m.entries.filter((e) => e.account.id === account.id && monthKey(e.txn.date) === mk);
  const moneyIn = sum(mine.filter((e) => e.txn.amount > 0).map((e) => e.txn.amount));
  const moneyOut = sum(mine.filter((e) => e.txn.amount < 0).map((e) => -e.txn.amount));
  return (
    <div className="card">
      <div className="card-title"><h2>{account.name}</h2>{account.spendable ? <span className="badge good">Counts as spendable</span> : <span className="badge">Not spendable</span>}</div>
      <div className="kpis">
        <div className="kpi"><div className="label">{account.available !== undefined ? "Available" : "Balance"}</div><div className="v">{fmtMoney(account.available ?? bal)}</div></div>
        <div className="kpi"><div className="label">In this month</div><div className="v pos">{fmtMoney(moneyIn, { cents: false })}</div></div>
        <div className="kpi"><div className="label">Out this month</div><div className="v">{fmtMoney(moneyOut, { cents: false })}</div></div>
      </div>
      <p className="tiny muted" style={{ marginTop: 10 }}>Money in and out here includes transfers between your accounts, since they really did move through this account.</p>
    </div>
  );
}

export { Money };
