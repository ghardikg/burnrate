import { useState } from "react";
import { periodLabel } from "../../shared/recurring";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useApp } from "../store";
import { api } from "../api";
import { Icons as I, CatIcon, CategorySelect, Seg, Sheet, MoneyInput, toCents, Field, kindLabel, Empty } from "../ui";
import { CAT } from "../../shared/categories";
import { AiDisclosure, useAiConsent } from "../components/Disclosures";
import type { CategoryId, SplitPart } from "../../shared/types";
import { equalShares, fmtDate, fmtMoney, sum, uid, daysBetween } from "../../shared/util";
import { FeatureTip } from "../components/Tour";

export function TxnDetail() {
  const { id } = useParams();
  const { model: m, state, dispatch, toast, mode } = useApp();
  const nav = useNavigate();
  const e = id ? m.byId.get(id) : undefined;
  const [sheet, setSheet] = useState<null | "split" | "parts" | "refund">(null);
  const [note, setNote] = useState(e?.txn.note ?? "");
  const [scope, setScope] = useState<"one" | "merchant">("one");
  if (!e) return <div className="card"><Empty icon={<I.SearchX size={32} />} title="Transaction not found"><Link to="/activity">Back to activity</Link></Empty></div>;
  const t = e.txn;
  const split = state.splits.find((s) => s.txnId === t.id);
  const refund = state.refunds.find((r) => r.txnId === t.id);
  const refundReceivedFor = state.refunds.filter((r) => r.received.some((x) => x.txnId === t.id));
  const k = kindLabel(e);
  const isOut = t.amount < 0;
  const rule = state.rules.find((r) => r.merchantKey === e.mkey);

  const setCat = (c: CategoryId) => {
    const prev = t.userCategory;
    dispatch({ type: "setCategory", id: t.id, category: c, scope, ruleId: uid("rule_"), now: new Date().toISOString() });
    toast(scope === "merchant" ? `All ${e.merchant} transactions will be ${CAT[c].name}.` : `Changed to ${CAT[c].name}.`, scope === "one" && prev !== undefined ? () => dispatch({ type: "setCategory", id: t.id, category: prev, scope: "one", ruleId: "", now: "" }) : undefined);
  };

  return (
    <>
      <FeatureTip id="txn" />
      <button className="btn btn-text" style={{ alignSelf: "flex-start" }} onClick={() => nav(-1)}><I.ArrowLeft size={18} /> Back</button>
      <div className="grid2">
        <div className="stack-l">
          <div className="card stack">
            <div className="row">
              <CatIcon id={e.category} size={52} />
              <div className="grow">
                <h1 style={{ fontSize: 24 }}>{e.merchant}</h1>
                <p className="small muted">{fmtDate(t.date, { weekday: "long", month: "long", day: "numeric", year: "numeric" })} · {e.account.name}{e.account.mask ? ` ··${e.account.mask}` : ""}</p>
              </div>
            </div>
            <div className={"big " + (isOut ? "" : "pos")}>{fmtMoney(t.amount, { sign: !isOut })}</div>
            <div className="row wrap" style={{ gap: 6 }}>
              {t.pending && <span className="badge warn">Pending</span>}
              {k && <span className="badge">{k}</span>}
              {e.othersShare > 0 && <span className="badge terra">Your share {fmtMoney(e.spend)}</span>}
            </div>
            {t.postedFrom && <div className="inset small"><I.Clock3 size={14} /> Pending as <b>{fmtMoney(-t.postedFrom.amount)}</b> on {fmtDate(t.postedFrom.date)}, posted as <b>{fmtMoney(-t.amount)}</b>{Math.abs(t.amount) > Math.abs(t.postedFrom.amount) ? " (tip added)" : ""}. It's one transaction, counted once.</div>}
            {(t.about || t.repeats) && <p className="small muted">{t.about}{t.about && t.repeats ? " · " : ""}{t.repeats ? `Repeats ${periodLabel(t.repeats)}` : ""}</p>}
            <p className="tiny faint">Bank description: {t.rawName}</p>
            {e.kind === "transfer" && <div className="inset small">{e.transferReason}</div>}
            {e.kind === "repayment" && <div className="inset small">A friend paying you back. It lowers what they owe and isn't counted as income.</div>}
            {e.kind === "refund" && <div className="inset small">Money back. It lowers your {CAT[e.category].name} spending instead of counting as income.</div>}
          </div>

          {e.kind !== "transfer" && e.kind !== "repayment" && (
            <div className="card stack">
              <div className="card-title" style={{ marginBottom: 0 }}><h2>Category</h2></div>
              <div className="row wrap">
                <div className="grow" style={{ minWidth: 200 }}><CategorySelect value={e.category} onChange={setCat} /></div>
              </div>
              <Seg label="Apply to" value={scope} onChange={setScope} options={[{ v: "one", label: "Just this one" }, { v: "merchant", label: `Always for ${e.merchant}` }]} />
              <details>
                <summary className="small bold" style={{ cursor: "pointer", color: "var(--terra)" }}>Why this category?</summary>
                <p className="small muted" style={{ marginTop: 6 }}>{e.guess.reason}{e.guess.source !== "user" && e.guess.source !== "rule" ? ` (confidence: ${e.guess.confidence >= 0.8 ? "high" : e.guess.confidence >= 0.6 ? "medium" : "low"})` : ""}</p>
                {rule && e.guess.source === "user" && <p className="small muted" style={{ marginTop: 4 }}>There's also a rule for {rule.merchant} → {CAT[rule.category].name}.</p>}
              </details>
              {isOut && (
                <div className="row between">
                  <div><div className="bold">Split across categories</div><div className="small muted">{t.parts ? t.parts.map((p) => `${CAT[p.category].name} ${fmtMoney(p.amount)}`).join(" · ") : "e.g. part groceries, part household"}</div></div>
                  <button className="btn btn-ghost btn-sm" onClick={() => setSheet("parts")}>{t.parts ? "Edit" : "Itemize"}</button>
                </div>
              )}
            </div>
          )}

          <div className="card stack">
            <h2>Note</h2>
            <textarea className="input" rows={2} value={note} placeholder="Add a note" onChange={(ev) => setNote(ev.target.value)} onBlur={() => note !== (t.note ?? "") && dispatch({ type: "updateTxn", id: t.id, patch: { note: note.trim() || undefined } })} />
          </div>
        </div>

        <div className="stack-l">
          {isOut && e.kind === "expense" && (
            <div className="card stack">
              <div className="card-title" style={{ marginBottom: 0 }}><h2><I.Users size={20} /> Split with friends</h2></div>
              {split ? (
                <>
                  <p className="small">Your share <b>{fmtMoney(e.spend)}</b> · others owe <b className="pos">{fmtMoney(e.othersShare)}</b></p>
                  <div className="list">{split.shares.map((s) => <div key={s.personId} className="row between small"><span className="bold">{state.people.find((p) => p.id === s.personId)?.name}</span><span className="num">{fmtMoney(s.amount)}</span></div>)}</div>
                  <div className="row"><Link to="/split" className="btn btn-ghost btn-sm">Open Split</Link><button className="btn btn-text btn-sm" onClick={() => { const s = split; dispatch({ type: "deleteSplit", id: s.id }); toast("Split removed.", () => dispatch({ type: "addSplit", split: s })); }}>Remove split</button></div>
                </>
              ) : <><p className="small muted">Only your share counts as your spending. The rest shows as owed to you.</p><button className="btn btn-primary btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setSheet("split")}>Split this</button></>}
            </div>
          )}

          {isOut && e.kind === "expense" && (
            <div className="card stack">
              <div className="card-title" style={{ marginBottom: 0 }}><h2><I.Undo2 size={20} /> Refund</h2></div>
              {refund ? (() => {
                const got = sum(refund.received.map((r) => r.amount));
                return (
                  <>
                    <p className="small">Expecting <b>{fmtMoney(refund.amount)}</b> · received <b className="pos">{fmtMoney(got)}</b> · <b>{fmtMoney(Math.max(0, refund.amount - got))}</b> still to come</p>
                    <p className="tiny muted">Expected refunds never count as money until they arrive.</p>
                    <button className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setSheet("refund")}>Manage refund</button>
                  </>
                );
              })() : <><p className="small muted">Returned something? Track the money you're waiting for.</p><button className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setSheet("refund")}>I'm expecting a refund</button></>}
            </div>
          )}
          {refundReceivedFor.length > 0 && <div className="card small">This is a refund for <Link to={`/activity/${refundReceivedFor[0].txnId}`}>{m.byId.get(refundReceivedFor[0].txnId)?.merchant ?? "a purchase"}</Link>.</div>}

          <div className="card stack">
            <h2>Transfer?</h2>
            <p className="small muted">Money moving between your own accounts isn't spending or income.</p>
            <Seg label="Transfer" value={t.userTransfer === true ? "yes" : t.userTransfer === false ? "no" : "auto"} onChange={(v) => dispatch({ type: "updateTxn", id: t.id, patch: { userTransfer: v === "yes" ? true : v === "no" ? false : undefined } })}
              options={[{ v: "auto", label: `Auto (${e.kind === "transfer" ? "yes" : "no"})` }, { v: "yes", label: "It's a transfer" }, { v: "no", label: "Not a transfer" }]} />
          </div>

          {t.source === "manual" && <button className="btn btn-text" onClick={() => { dispatch({ type: "deleteTxn", id: t.id }); toast("Deleted."); nav("/activity"); }}><I.Trash2 size={16} /> Delete transaction</button>}
          {mode === "demo" && <p className="tiny muted center">Sample data: changes last until you leave.</p>}
        </div>
      </div>
      {sheet === "split" && <SplitSheet txnId={t.id} total={-t.amount} date={t.date} description={e.merchant} onClose={() => setSheet(null)} />}
      {sheet === "parts" && <PartsSheet txnId={t.id} total={-t.amount} initial={t.parts} fallback={e.category} onClose={() => setSheet(null)} />}
      {sheet === "refund" && <RefundSheet txnId={t.id} onClose={() => setSheet(null)} />}
    </>
  );
}

export function SplitSheet({ txnId, total: initialTotal, date, description: initialDesc, onClose }: { txnId?: string; total?: number; date: string; description?: string; onClose: () => void }) {
  const { state, dispatch, toast } = useApp();
  const [desc, setDesc] = useState(initialDesc ?? "");
  const [totalStr, setTotalStr] = useState(initialTotal ? (initialTotal / 100).toFixed(2) : "");
  const [picked, setPicked] = useState<string[]>([]);
  const [newName, setNewName] = useState("");
  const [extraPeople, setExtraPeople] = useState<{ id: string; name: string }[]>([]);
  const [mode, setMode] = useState<"equal" | "custom">("equal");
  const [custom, setCustom] = useState<Record<string, string>>({});
  const total = initialTotal ?? toCents(totalStr) ?? 0;
  const people = [...state.people, ...extraPeople];
  const eq = equalShares(total, picked.length + 1);
  const shares = picked.map((pid, i) => ({ personId: pid, amount: mode === "equal" ? eq[i + 1] : toCents(custom[pid] ?? "") ?? 0 }));
  const others = sum(shares.map((s) => s.amount));
  const mine = total - others;
  const valid = total > 0 && picked.length > 0 && mine >= 0 && shares.every((s) => s.amount > 0) && desc.trim();
  const addPerson = () => { const n = newName.trim(); if (!n) return; const p = { id: uid("p_"), name: n }; setExtraPeople([...extraPeople, p]); setPicked([...picked, p.id]); setNewName(""); };
  const save = () => {
    if (!valid) return;
    const actions = extraPeople.filter((p) => picked.includes(p.id)).map((p) => ({ type: "addPerson" as const, person: p }));
    dispatch([...actions, { type: "addSplit", split: { id: uid("sp_"), txnId, description: desc.trim(), date, total, mode, shares, createdAt: new Date().toISOString() } }]);
    toast(`Split saved. Friends owe you ${fmtMoney(others)}.`);
    onClose();
  };
  return (
    <Sheet title="Split with friends" onClose={onClose}>
      <div className="stack">
        <Field label="What for"><input className="input" value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. Costco run" /></Field>
        {initialTotal === undefined && <Field label="Total"><MoneyInput value={totalStr} onChange={setTotalStr} /></Field>}
        <div className="field"><span>Who's in (you're included)</span>
          <div className="chips">
            {people.map((p) => <button key={p.id} className={"chip" + (picked.includes(p.id) ? " on" : "")} aria-pressed={picked.includes(p.id)} onClick={() => setPicked(picked.includes(p.id) ? picked.filter((x) => x !== p.id) : [...picked, p.id])}>{p.name}</button>)}
          </div>
          <div className="row"><input className="input" placeholder="Add a person" value={newName} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addPerson()} /><button className="btn btn-ghost" onClick={addPerson} disabled={!newName.trim()}>Add</button></div>
        </div>
        <Seg label="How" value={mode} onChange={setMode} options={[{ v: "equal", label: "Equally" }, { v: "custom", label: "Custom amounts" }]} />
        {picked.length > 0 && (
          <div className="inset stack" style={{ gap: 8 }}>
            <div className="row between"><span className="bold">You</span><span className={"num bold " + (mine < 0 ? "neg" : "")}>{fmtMoney(mine)}</span></div>
            {shares.map((s) => (
              <div key={s.personId} className="row between">
                <span className="bold">{people.find((p) => p.id === s.personId)?.name}</span>
                {mode === "equal" ? <span className="num">{fmtMoney(s.amount)}</span> : <div style={{ width: 130 }}><MoneyInput value={custom[s.personId] ?? ""} onChange={(v) => setCustom({ ...custom, [s.personId]: v })} /></div>}
              </div>
            ))}
            {mine < 0 && <p className="small neg bold">Shares add up to more than the total.</p>}
          </div>
        )}
        <button className="btn btn-primary" disabled={!valid} onClick={save}>Save split</button>
      </div>
    </Sheet>
  );
}

function PartsSheet({ txnId, total, initial, fallback, onClose }: { txnId: string; total: number; initial?: SplitPart[]; fallback: CategoryId; onClose: () => void }) {
  const { dispatch, toast, mode } = useApp();
  const [parts, setParts] = useState<{ id: string; category: CategoryId; amount: string; label: string }[]>(
    initial?.map((p) => ({ ...p, amount: (p.amount / 100).toFixed(2), label: p.label ?? "" })) ?? [{ id: uid(), category: fallback, amount: (total / 100).toFixed(2), label: "" }, { id: uid(), category: "shopping", amount: "", label: "" }],
  );
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const consent = useAiConsent();
  const [askAi, setAskAi] = useState(false);
  const amounts = parts.map((p) => toCents(p.amount) ?? 0);
  const left = total - sum(amounts);
  const ok = left === 0 && parts.every((p, i) => amounts[i] > 0);
  const upd = (i: number, patch: Partial<(typeof parts)[number]>) => setParts(parts.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const readReceipt = async (f: File) => {
    setBusy(true); setErr("");
    try {
      if (f.size > 8_000_000) throw new Error("That photo is too large (max 8 MB).");
      const b64 = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(f); });
      const r = await api<{ parts: { label: string; category: CategoryId; amount: number }[] }>("/receipt", { image: b64, mediaType: f.type || "image/jpeg", total });
      if (!r.parts.length) throw new Error("Couldn't read any lines from that photo.");
      // make the parts add up to the exact charge (tax and rounding go to the biggest line)
      const cents = r.parts.map((p) => Math.max(1, Math.round(p.amount)));
      const diff = total - sum(cents);
      const big = cents.indexOf(Math.max(...cents));
      cents[big] += diff;
      setParts(r.parts.map((p, i) => ({ id: uid(), category: p.category, label: p.label, amount: (cents[i] / 100).toFixed(2) })));
      dispatch({ type: "updateTxn", id: txnId, patch: { receiptName: f.name } });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title="Split across categories" onClose={onClose} wide>
      <div className="stack">
        <p className="small muted">The parts must add up to exactly {fmtMoney(total)}.</p>
        {err && <div className="error">{err}</div>}
        {askAi ? <div className="inset"><AiDisclosure compact onAgree={() => { consent.agree(); setAskAi(false); }} /></div>
        : mode === "user" && !consent.consented ? <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setAskAi(true)}><I.Camera size={16} /> Read a receipt photo</button>
        : <label className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} aria-disabled={mode !== "user"}>
          {busy ? <span className="spinner" style={{ width: 16, height: 16, borderWidth: 3 }} /> : <I.Camera size={16} />} {mode === "user" ? "Read a receipt photo" : "Receipt reading needs an account"}
          <input type="file" accept="image/*" hidden disabled={mode !== "user" || busy} onChange={(e) => e.target.files?.[0] && readReceipt(e.target.files[0])} />
        </label>}
        {parts.map((p, i) => (
          <div key={p.id} className="row wrap" style={{ gap: 8 }}>
            <div style={{ flex: "1 1 160px" }}><CategorySelect value={p.category} onChange={(c) => upd(i, { category: c })} includeIncome={false} /></div>
            <input className="input" style={{ flex: "2 1 160px" }} placeholder="Label (optional)" value={p.label} onChange={(e) => upd(i, { label: e.target.value })} />
            <div style={{ flex: "0 1 130px" }}><MoneyInput value={p.amount} onChange={(v) => upd(i, { amount: v })} /></div>
            <button className="icon-btn" aria-label="Remove part" disabled={parts.length <= 1} onClick={() => setParts(parts.filter((_, j) => j !== i))}><I.X size={16} /></button>
          </div>
        ))}
        <div className="row between">
          <button className="btn btn-text btn-sm" onClick={() => setParts([...parts, { id: uid(), category: "other", amount: left > 0 ? (left / 100).toFixed(2) : "", label: "" }])}><I.Plus size={16} /> Add part</button>
          <span className={"bold small " + (left === 0 ? "pos" : "neg")}>{left === 0 ? "Adds up exactly" : left > 0 ? `${fmtMoney(left)} left to assign` : `${fmtMoney(-left)} too much`}</span>
        </div>
        <div className="row">
          {initial && <button className="btn btn-ghost" onClick={() => { dispatch({ type: "setParts", id: txnId, parts: null }); onClose(); }}>Remove split</button>}
          <button className="btn btn-primary grow" disabled={!ok} onClick={() => { dispatch({ type: "setParts", id: txnId, parts: parts.map((p, i) => ({ id: p.id, category: p.category, amount: amounts[i], label: p.label.trim() || undefined })) }); toast("Saved."); onClose(); }}>Save</button>
        </div>
      </div>
    </Sheet>
  );
}

function RefundSheet({ txnId, onClose }: { txnId: string; onClose: () => void }) {
  const { state, model: m, dispatch, toast } = useApp();
  const e = m.byId.get(txnId)!;
  const refund = state.refunds.find((r) => r.txnId === txnId);
  const [amt, setAmt] = useState(((refund?.amount ?? -e.txn.amount) / 100).toFixed(2));
  const c = toCents(amt);
  const got = refund ? sum(refund.received.map((r) => r.amount)) : 0;
  const used = new Set(state.refunds.flatMap((r) => r.received.map((x) => x.txnId)));
  // money coming back: credits on any account after the purchase, same merchant first
  const candidates = m.entries.filter((x) => x.txn.amount > 0 && x.kind !== "transfer" && x.kind !== "repayment" && x.txn.date >= e.txn.date && daysBetween(e.txn.date, x.txn.date) <= 120 && !used.has(x.txn.id))
    .sort((a, b) => Number(b.mkey === e.mkey) - Number(a.mkey === e.mkey)).slice(0, 6);
  const save = () => {
    if (!c) return;
    if (refund) dispatch({ type: "updateRefund", id: refund.id, amount: c });
    else dispatch({ type: "addRefund", refund: { id: uid("rf_"), txnId, amount: c, received: [], createdAt: new Date().toISOString() } });
    toast("Refund tracked.");
  };
  return (
    <Sheet title="Expected refund" onClose={onClose}>
      <div className="stack">
        <Field label="How much are you expecting back?"><MoneyInput value={amt} onChange={setAmt} /></Field>
        <button className="btn btn-primary" disabled={!c} onClick={save}>{refund ? "Update amount" : "Track refund"}</button>
        {refund && (
          <>
            <div className="inset small">Received <b className="pos">{fmtMoney(got)}</b> of {fmtMoney(refund.amount)} · <b>{fmtMoney(Math.max(0, refund.amount - got))}</b> still to come</div>
            {refund.received.map((r) => (
              <div key={r.txnId} className="row between small"><span>{m.byId.get(r.txnId)?.merchant} · {fmtDate(m.byId.get(r.txnId)?.txn.date ?? "")}</span><span className="row"><b className="pos num">{fmtMoney(r.amount)}</b><button className="btn btn-text btn-sm" onClick={() => dispatch({ type: "unlinkRefund", id: refund.id, txnId: r.txnId })}>Unlink</button></span></div>
            ))}
            {refund.amount - got > 0 && (
              <>
                <h3>Did it arrive?</h3>
                {candidates.length === 0 ? <p className="small muted">No incoming money yet that looks like this refund.</p> : candidates.map((x) => (
                  <div key={x.txn.id} className="row between small">
                    <span className="grow ellipsis">{x.merchant} · {fmtDate(x.txn.date)} · <b className="pos">{fmtMoney(x.txn.amount)}</b></span>
                    <button className="btn btn-good btn-sm" onClick={() => { dispatch({ type: "linkRefund", id: refund.id, txnId: x.txn.id, amount: Math.min(x.txn.amount, refund.amount - got) }); toast("Linked."); }}>This is it</button>
                  </div>
                ))}
              </>
            )}
            <button className="btn btn-text" onClick={() => { dispatch({ type: "deleteRefund", id: refund.id }); onClose(); }}>Stop tracking</button>
          </>
        )}
      </div>
    </Sheet>
  );
}
