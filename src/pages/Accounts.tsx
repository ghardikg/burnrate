import { useEffect, useState } from "react";
import { ConnectBankSheet } from "../components/Disclosures";
import { StatementImportSheet } from "./StatementImport";
import { useApp } from "../store";
import { api } from "../api";
import { Icons as I, Sheet, Field, MoneyInput, toCents, Toggle, Seg } from "../ui";
import { defaultSpendable } from "../../shared/reducer";
import { csvToTxns, guessMapping, parseCSV, type CsvMapping } from "../../shared/csv";
import type { AccountType } from "../../shared/types";
import { uid, fmtMoney, todayLocal } from "../../shared/util";

// ---------- Plaid Link ----------
declare global { interface Window { Plaid?: { create: (o: Record<string, unknown>) => { open: () => void; destroy: () => void } } } }
function loadPlaidScript(): Promise<void> {
  if (window.Plaid) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
    s.onload = () => res(); s.onerror = () => rej(new Error("Couldn't load Plaid."));
    document.head.appendChild(s);
  });
}
/** Opens Plaid Link. With itemId it runs in "update mode" to reconnect a bank. */
export async function openPlaid(opts: { itemId?: string; onDone: (msg: string) => void; onError: (msg: string) => void }) {
  try {
    await loadPlaidScript();
    const { link_token } = await api<{ link_token: string }>("/plaid/link-token", opts.itemId ? { itemId: opts.itemId } : {});
    const handler = window.Plaid!.create({
      token: link_token,
      onSuccess: async (public_token: string, meta: { institution?: { name?: string } }) => {
        try {
          if (opts.itemId) { await api("/plaid/reconnected", { itemId: opts.itemId }); opts.onDone("Reconnected and synced."); }
          else { const r = await api<{ added: number }>("/plaid/exchange", { public_token, institution: meta.institution?.name }); opts.onDone(`Connected ${meta.institution?.name ?? "your bank"}: ${r.added} transactions.`); }
        } catch (e) { opts.onError((e as Error).message); }
        handler.destroy();
      },
      onExit: (err: { display_message?: string } | null) => { if (err) opts.onError(err.display_message ?? "Connection cancelled."); handler.destroy(); },
    });
    handler.open();
  } catch (e) { opts.onError((e as Error).message); }
}

export function AddAccountSheet({ onClose }: { onClose: () => void }) {
  const { mode, config, dispatch, reload, toast } = useApp();
  const [step, setStep] = useState<"choose" | "manual" | "csv" | "statement" | "bank">("choose");
  const [name, setName] = useState("Cash");
  const [type, setType] = useState<AccountType>("cash");
  const [bal, setBal] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const connect = () => { setErr(""); setStep("bank"); };
  const saveManual = () => {
    const c = toCents(bal || "0");
    if (c === null) return setErr("Enter a balance like 120.50");
    dispatch({ type: "addAccount", account: { id: uid("a_"), name: name.trim() || "Account", type, balance: c, balanceMode: "computed", spendable: defaultSpendable(type), source: "manual" } });
    toast("Account added.");
    onClose();
  };

  if (step === "csv") return <ImportCsvSheet onClose={onClose} />;
  if (step === "statement") return <StatementImportSheet onClose={onClose} />;
  if (step === "bank") return <ConnectBankSheet onClose={onClose} onDone={async (msg) => { await reload(); toast(msg); }} onError={(m) => { setErr(m); setStep("choose"); }} />;
  return (
    <Sheet title="Add account" onClose={onClose}>
      {step === "choose" ? (
        <div className="stack">
          {err && <div className="error">{err}</div>}
          <button className="card click tight" onClick={connect} disabled={busy || mode !== "user" || !config.plaid}>
            <div className="row"><span className="cat-icon" style={{ background: "var(--terra-soft)", color: "var(--terra)" }}><I.Landmark size={20} /></span>
              <div className="grow"><h3>Connect a bank</h3><p className="small muted">{mode === "demo" ? "Sign in to connect a real bank." : !config.plaid ? "Bank connections aren't set up on this server yet." : "Checking, savings, credit cards, loans and investments through Plaid. BurnRate never sees your bank login."}</p></div>
              {busy ? <span className="spinner" /> : <I.ChevronRight />}</div>
          </button>
          <button className="card click tight" onClick={() => setStep("statement")}>
            <div className="row"><span className="cat-icon" style={{ background: "var(--terra-soft)", color: "var(--terra)" }}><I.FileText size={20} /></span>
              <div className="grow"><h3>Upload statements</h3><p className="small muted">PDF statements from your bank or card. BurnRate reads every transaction and finds your bills and subscriptions.</p></div><I.ChevronRight /></div>
          </button>
          <button className="card click tight" onClick={() => setStep("manual")}>
            <div className="row"><span className="cat-icon" style={{ background: "var(--emerald-soft)", color: "var(--emerald)" }}><I.Banknote size={20} /></span>
              <div className="grow"><h3>Add by hand</h3><p className="small muted">Cash, a wallet, or any account you'll update yourself.</p></div><I.ChevronRight /></div>
          </button>
          <button className="card click tight" onClick={() => setStep("csv")}>
            <div className="row"><span className="cat-icon" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}><I.FileSpreadsheet size={20} /></span>
              <div className="grow"><h3>Import a CSV</h3><p className="small muted">Download transactions from your bank's website and bring them in.</p></div><I.ChevronRight /></div>
          </button>
        </div>
      ) : (
        <div className="stack">
          {err && <div className="error">{err}</div>}
          <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label="Type">
            <select className="input" value={type} onChange={(e) => { const t = e.target.value as AccountType; setType(t); if (["Cash", "Checking", "Savings", "Credit card", "Loan", "Investments"].includes(name)) setName({ cash: "Cash", checking: "Checking", savings: "Savings", credit: "Credit card", loan: "Loan", investment: "Investments" }[t]); }}>
              <option value="cash">Cash</option><option value="checking">Checking</option><option value="savings">Savings</option><option value="credit">Credit card</option><option value="loan">Loan</option><option value="investment">Investment</option>
            </select>
          </Field>
          <Field label={type === "credit" || type === "loan" ? "Amount owed today" : "Balance today"} hint="Transactions you add later are added on top.">
            <MoneyInput value={bal} onChange={setBal} />
          </Field>
          <div className="row"><button className="btn btn-ghost" onClick={() => setStep("choose")}>Back</button><button className="btn btn-primary grow" onClick={saveManual}>Add account</button></div>
        </div>
      )}
    </Sheet>
  );
}

export function ImportCsvSheet({ onClose, accountId: initial }: { onClose: () => void; accountId?: string }) {
  const { state, dispatch, toast } = useApp();
  const accounts = state.accounts.filter((a) => a.type !== "investment");
  const [accountId, setAccountId] = useState(initial ?? accounts[0]?.id ?? "");
  const [rows, setRows] = useState<string[][]>([]);
  const [fileName, setFileName] = useState("");
  const [map, setMap] = useState<CsvMapping | null>(null);
  const [hasHeader, setHasHeader] = useState(true);
  const account = state.accounts.find((a) => a.id === accountId);
  useEffect(() => { if (rows.length) setMap(guessMapping(hasHeader ? rows[0] : rows[0].map((_, i) => "col" + i), account)); }, [rows, hasHeader, accountId]); // eslint-disable-line

  const onFile = async (f: File) => { setFileName(f.name); const r = parseCSV(await f.text()); setRows(r); setHasHeader(r.length > 0 && !/\d{1,4}[-/]\d{1,2}[-/]\d{1,4}/.test(r[0].join(","))); };
  const body = hasHeader ? rows.slice(1) : rows;
  const parsed = map && accountId ? csvToTxns(body, accountId, map) : null;
  const existing = new Set(state.txns.filter((t) => t.accountId === accountId).map((t) => t.externalId));
  const fresh = parsed ? parsed.txns.filter((t) => !existing.has(t.externalId)).length : 0;
  const header = rows[0] ?? [];
  const col = (k: keyof CsvMapping, label: string) => (
    <Field label={label}>
      <select className="input" value={(map?.[k] as number | undefined) ?? -1} onChange={(e) => setMap({ ...map!, [k]: Number(e.target.value) < 0 ? undefined : Number(e.target.value) })}>
        <option value={-1}>—</option>
        {header.map((h, i) => <option key={i} value={i}>{hasHeader ? h || `Column ${i + 1}` : `Column ${i + 1} (${h})`}</option>)}
      </select>
    </Field>
  );
  const doImport = () => {
    if (!parsed) return;
    dispatch([
      { type: "ingest", txns: parsed.txns, now: new Date().toISOString() },
      { type: "recordImport", record: { id: uid("imp_"), accountId, fileName, at: new Date().toISOString(), added: fresh, skipped: parsed.txns.length - fresh } },
    ]);
    toast(`Imported ${fresh} new transactions${parsed.txns.length - fresh ? `, skipped ${parsed.txns.length - fresh} already here` : ""}.`);
    onClose();
  };
  return (
    <Sheet title="Import a CSV" onClose={onClose} wide>
      <div className="stack">
        {!accounts.length ? <div className="warnbox"><I.Info size={18} />Add an account first, then import its transactions into it.</div> : (
          <>
            <Field label="Into account"><select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.mask ? ` ··${a.mask}` : ""}</option>)}</select></Field>
            <Field label="CSV file" hint="Importing the same file again never creates duplicates."><input className="input" type="file" accept=".csv,text/csv" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} /></Field>
            {rows.length > 0 && map && (
              <>
                <label className="row small bold"><input type="checkbox" checked={hasHeader} onChange={(e) => setHasHeader(e.target.checked)} /> First row is column names</label>
                <div className="grid3">
                  {col("date", "Date")}{col("description", "Description")}{map.amount !== undefined || (map.debit === undefined && map.credit === undefined) ? col("amount", "Amount") : <>{col("debit", "Money out")}{col("credit", "Money in")}</>}
                </div>
                {map.amount !== undefined && <label className="row small bold"><input type="checkbox" checked={map.invert} onChange={(e) => setMap({ ...map, invert: e.target.checked })} /> Purchases are positive numbers in this file (common for credit cards)</label>}
                {parsed && (
                  <div className="inset small">
                    <b>{parsed.txns.length}</b> rows read · <b className="pos">{fresh} new</b> · {parsed.txns.length - fresh} already imported{parsed.errors ? ` · ${parsed.errors} rows skipped (missing date or amount)` : ""}
                    <table className="tbl" style={{ marginTop: 8 }}><tbody>
                      {parsed.txns.slice(0, 4).map((t) => <tr key={t.externalId}><td>{t.date}</td><td className="ellipsis" style={{ maxWidth: 260 }}>{t.rawName}</td><td className={"r " + (t.amount > 0 ? "pos" : "")}>{fmtMoney(t.amount, { sign: t.amount > 0 })}</td></tr>)}
                    </tbody></table>
                  </div>
                )}
                <button className="btn btn-primary" disabled={!parsed || !parsed.txns.length} onClick={doImport}>Import {fresh} transactions</button>
              </>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

export function EditAccountSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const { state, dispatch, toast } = useApp();
  const a = state.accounts.find((x) => x.id === id);
  const [name, setName] = useState(a?.name ?? "");
  const [bal, setBal] = useState(a ? (a.balance / 100).toFixed(2) : "");
  const [confirmDel, setConfirmDel] = useState(false);
  if (!a) return null;
  const manual = a.source === "manual";
  const save = () => {
    const c = toCents(bal);
    dispatch({ type: "updateAccount", id, patch: { name: name.trim() || a.name, ...(manual && c !== null ? { balance: c } : {}) } });
    toast("Saved."); onClose();
  };
  return (
    <Sheet title="Edit account" onClose={onClose}>
      <div className="stack">
        <Field label="Name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {manual && <Field label={a.balanceMode === "computed" ? "Starting balance" : "Balance"} hint={a.balanceMode === "computed" ? "Transactions on this account are added to this." : undefined}><MoneyInput value={bal} onChange={setBal} /></Field>}
        {a.type !== "credit" && a.type !== "loan" && a.type !== "investment" && (
          <div className="row between"><div><div className="bold">Spendable cash</div><div className="small muted">Counts toward money you can spend</div></div><Toggle on={a.spendable} label="Spendable cash" onChange={(v) => dispatch({ type: "updateAccount", id, patch: { spendable: v } })} /></div>
        )}
        <button className="btn btn-primary" onClick={save}>Save</button>
        {manual && (!confirmDel ? <button className="btn btn-text" onClick={() => setConfirmDel(true)}>Remove this account</button> : (
          <div className="warnbox"><span className="grow">This removes the account and its {state.txns.filter((t) => t.accountId === id).length} transactions.</span><button className="btn btn-danger btn-sm" onClick={() => { dispatch({ type: "removeAccount", id }); toast("Account removed."); onClose(); }}>Remove</button></div>
        ))}
      </div>
    </Sheet>
  );
}

export function AddTxnSheet({ onClose }: { onClose: () => void }) {
  const { state, dispatch, toast } = useApp();
  const accounts = state.accounts.filter((a) => a.type !== "investment");
  const [kind, setKind] = useState<"expense" | "income">("expense");
  const [amt, setAmt] = useState("");
  const [name, setName] = useState("");
  const [date, setDate] = useState(todayLocal());
  const [accountId, setAccountId] = useState(accounts.find((a) => a.type === "cash")?.id ?? accounts[0]?.id ?? "");
  const c = toCents(amt);
  const save = () => {
    if (!c || !name.trim() || !accountId) return;
    dispatch({ type: "addTxn", txn: { id: uid("m_"), accountId, date, amount: kind === "expense" ? -c : c, rawName: name.trim(), pending: false, source: "manual", createdAt: new Date().toISOString() } });
    toast("Transaction added."); onClose();
  };
  if (!accounts.length) return <Sheet title="Add transaction" onClose={onClose}><div className="warnbox">Add an account first (for example, Cash).</div></Sheet>;
  return (
    <Sheet title="Add transaction" onClose={onClose}>
      <div className="stack">
        <Seg label="Type" value={kind} onChange={setKind} options={[{ v: "expense", label: "Expense" }, { v: "income", label: "Income" }]} />
        <Field label="Amount"><MoneyInput value={amt} onChange={setAmt} autoFocus /></Field>
        <Field label={kind === "expense" ? "Where" : "From"}><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "expense" ? "e.g. Farmers market" : "e.g. Tutoring"} /></Field>
        <div className="grid3" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <Field label="Date"><input className="input" type="date" value={date} max={todayLocal()} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label="Account"><select className="input" value={accountId} onChange={(e) => setAccountId(e.target.value)}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        </div>
        <button className="btn btn-primary" disabled={!c || !name.trim()} onClick={save}>Add {kind}</button>
      </div>
    </Sheet>
  );
}
