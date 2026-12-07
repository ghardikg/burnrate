import { useState } from "react";
import { Link } from "react-router-dom";
import { useApp } from "../store";
import { Icons as I, Sheet, MoneyInput, toCents, Field, Empty, useCopy } from "../ui";
import { SplitSheet } from "./TxnDetail";
import { reminderText, type PersonBalance } from "../../shared/splits";
import { fmtDate, fmtMoney, uid, sum } from "../../shared/util";
import { FeatureTip } from "../components/Tour";

export function Split() {
  const { state, model: m, dispatch, toast } = useApp();
  const [newSplit, setNewSplit] = useState(false);
  const [repay, setRepay] = useState<PersonBalance | null>(null);
  const [remind, setRemind] = useState<PersonBalance | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const fb = m.friends;
  const owing = fb.people.filter((p) => p.owed > 0);
  const history = [...state.repayments].sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 12);
  const splits = [...state.splits].sort((a, b) => (a.date < b.date ? 1 : -1));

  return (
    <>
      <FeatureTip id="split" />
      <div className="row between wrap"><h1>Split</h1><button className="btn btn-primary" onClick={() => setNewSplit(true)}><I.Plus size={18} /> New split</button></div>
      <div className="grid2">
        <div className="stack-l">
          <div className="card">
            <div className="label">Friends owe you</div>
            <div className="big pos">{fmtMoney(fb.total)}</div>
            <p className="small muted" style={{ marginTop: 6 }}>Only your share of a split counts as your spending. When friends pay you back it lowers what they owe; it isn't income.</p>
            {owing.length > 1 && (!confirmAll ? <button className="btn btn-ghost btn-sm" style={{ marginTop: 12 }} onClick={() => setConfirmAll(true)}>Mark everyone as paid</button> : (
              <div className="warnbox" style={{ marginTop: 12 }}><span className="grow">Record {fmtMoney(fb.total)} of repayments from {owing.length} people?</span>
                <button className="btn btn-good btn-sm" onClick={() => {
                  const ids = state.people.map(() => uid("rp_"));
                  const before = new Set(state.repayments.map((r) => r.id));
                  dispatch({ type: "markAllPaid", date: m.today, now: new Date().toISOString(), ids });
                  setConfirmAll(false);
                  toast("Everyone's marked as paid.", () => dispatch(ids.filter((id) => !before.has(id)).map((id) => ({ type: "deleteRepayment" as const, id }))));
                }}>Yes</button><button className="btn btn-text btn-sm" onClick={() => setConfirmAll(false)}>Cancel</button></div>
            ))}
          </div>

          {m.repaySuggestions.length > 0 && (
            <div className="card stack">
              <h2><I.Sparkles size={18} /> Looks like a repayment</h2>
              {m.repaySuggestions.map((s) => (
                <div key={s.txnId} className="row wrap between">
                  <div className="grow"><div className="bold">{fmtMoney(s.amount)} from {s.name}?</div><div className="small muted">{s.merchant} deposit on {fmtDate(s.date)}</div></div>
                  <div className="row">
                    <button className="btn btn-good btn-sm" onClick={() => { const id = uid("rp_"); dispatch({ type: "addRepayment", repayment: { id, personId: s.personId, amount: s.amount, date: s.date, txnId: s.txnId, createdAt: new Date().toISOString() } }); toast(`Recorded ${fmtMoney(s.amount)} from ${s.name}.`, () => dispatch({ type: "deleteRepayment", id })); }}>Yes</button>
                    <button className="btn btn-text btn-sm" onClick={() => dispatch({ type: "setReviewed", key: "repay:" + s.txnId, value: true })}>No</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="card">
            <div className="card-title"><h2>Who owes what</h2></div>
            {owing.length === 0 ? <Empty icon={<I.HeartHandshake size={30} className="pos" />} title="All square">Nobody owes you anything right now.</Empty> : (
              <div className="list">
                {owing.map((p) => (
                  <div key={p.personId} className="list-item" style={{ cursor: "default", flexWrap: "wrap" }}>
                    <span className="cat-icon" style={{ background: "var(--emerald-soft)", color: "var(--emerald)", fontWeight: 900 }}>{p.name.slice(0, 1)}</span>
                    <div className="grow"><div className="bold">{p.name}</div><div className="small muted ellipsis">{p.items.map((i) => `${i.description} ${fmtMoney(i.owed)}`).join(" · ")}</div></div>
                    <span className="amt pos">{fmtMoney(p.owed)}</span>
                    <div className="row" style={{ width: "100%", justifyContent: "flex-end" }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => setRemind(p)}><I.Send size={14} /> Remind</button>
                      <button className="btn btn-good btn-sm" onClick={() => setRepay(p)}>Record repayment</button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="stack-l">
          <div className="card">
            <div className="card-title"><h2>Splits</h2></div>
            {splits.length === 0 ? <p className="muted small">No splits yet. Open a transaction and tap "Split this", or start a new one here.</p> : (
              <div className="list">
                {splits.map((s) => {
                  const mine = s.total - sum(s.shares.map((x) => x.amount));
                  return (
                    <div key={s.id} className="list-item" style={{ cursor: "default" }}>
                      <div className="grow">
                        <div className="bold">{s.txnId ? <Link to={`/activity/${s.txnId}`}>{s.description}</Link> : s.description}</div>
                        <div className="small muted">{fmtDate(s.date)} · {fmtMoney(s.total)} · you {fmtMoney(mine)} · {s.shares.map((x) => state.people.find((p) => p.id === x.personId)?.name.split(" ")[0]).join(", ")}</div>
                      </div>
                      <button className="icon-btn" aria-label={`Delete split ${s.description}`} onClick={() => { dispatch({ type: "deleteSplit", id: s.id }); toast("Split deleted.", () => dispatch({ type: "addSplit", split: s })); }}><I.Trash2 size={16} /></button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <div className="card">
            <div className="card-title"><h2>Repayments</h2></div>
            {history.length === 0 ? <p className="muted small">None yet.</p> : (
              <div className="list">
                {history.map((r) => (
                  <div key={r.id} className="list-item" style={{ cursor: "default" }}>
                    <div className="grow"><div className="bold">{state.people.find((p) => p.id === r.personId)?.name}</div><div className="small muted">{fmtDate(r.date)} · covers {r.allocations.map((al) => state.splits.find((s) => s.id === al.splitId)?.description ?? "a split").join(", ")}</div></div>
                    <span className="amt pos">{fmtMoney(r.amount)}</span>
                    <button className="btn btn-text btn-sm" onClick={() => { dispatch({ type: "deleteRepayment", id: r.id }); toast("Repayment undone."); }}>Undo</button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      {newSplit && <SplitSheet date={m.today} onClose={() => setNewSplit(false)} />}
      {repay && <RepaySheet p={repay} onClose={() => setRepay(null)} />}
      {remind && <RemindSheet p={remind} onClose={() => setRemind(null)} />}
    </>
  );
}

function RepaySheet({ p, onClose }: { p: PersonBalance; onClose: () => void }) {
  const { model: m, dispatch, toast } = useApp();
  const [amt, setAmt] = useState((p.owed / 100).toFixed(2));
  const c = toCents(amt);
  const ok = !!c && c <= p.owed;
  let left = c ?? 0;
  const covers = p.items.map((i) => { const a = Math.min(left, i.owed); left -= a; return { ...i, a }; }).filter((x) => x.a > 0);
  return (
    <Sheet title={`Repayment from ${p.name}`} onClose={onClose}>
      <div className="stack">
        <Field label="Amount" hint={`They owe ${fmtMoney(p.owed)} in total.`}><MoneyInput value={amt} onChange={setAmt} autoFocus /></Field>
        {c !== null && c > p.owed && <p className="small neg bold">That's more than they owe.</p>}
        {covers.length > 0 && <div className="inset small">Covers (oldest first): {covers.map((x) => `${x.description} ${fmtMoney(x.a)}${x.a < x.owed ? " (partly)" : ""}`).join(" · ")}</div>}
        <button className="btn btn-good" disabled={!ok} onClick={() => { const id = uid("rp_"); dispatch({ type: "addRepayment", repayment: { id, personId: p.personId, amount: c!, date: m.today, createdAt: new Date().toISOString() } }); toast(`Recorded ${fmtMoney(c!)} from ${p.name}.`, () => dispatch({ type: "deleteRepayment", id })); onClose(); }}>Record {c ? fmtMoney(c) : ""}</button>
        <p className="tiny muted">If the money landed in a connected account, accept the suggestion on the Split page instead so the deposit isn't counted as income.</p>
      </div>
    </Sheet>
  );
}

function RemindSheet({ p, onClose }: { p: PersonBalance; onClose: () => void }) {
  const [text, setText] = useState(reminderText(p));
  const [copied, copy] = useCopy();
  const canShare = typeof navigator !== "undefined" && "share" in navigator;
  return (
    <Sheet title={`Remind ${p.name.split(" ")[0]}`} onClose={onClose}>
      <div className="stack">
        <p className="small muted">BurnRate never messages anyone. Copy this or share it yourself.</p>
        <textarea className="input" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row">
          <button className="btn btn-primary grow" onClick={() => copy(text)}>{copied ? <><I.Check size={16} /> Copied</> : <><I.Copy size={16} /> Copy message</>}</button>
          {canShare && <button className="btn btn-ghost" onClick={() => navigator.share({ text }).catch(() => {})}><I.Share2 size={16} /> Share</button>}
        </div>
      </div>
    </Sheet>
  );
}
