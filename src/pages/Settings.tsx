import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { startRegistration, browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useApp } from "../store";
import { api } from "../api";
import { Icons as I, Toggle, Seg, MoneyInput, toCents, centsToInput, Field, Sheet, CatIcon } from "../ui";
import { AddAccountSheet, EditAccountSheet, ImportCsvSheet, openPlaid } from "./Accounts";
import { StatementImportSheet } from "./StatementImport";
import { sortAccounts, TYPE_STYLE } from "./Home";
import { CAT } from "../../shared/categories";
import { emptyState, type AppState } from "../../shared/types";
import { fmtMoney, fmtDate } from "../../shared/util";
import { FeatureTip, useTips } from "../components/Tour";
import { ConnectBankSheet, DisconnectSheet, DeleteAccountSheet, useAiConsent, AiDisclosure } from "../components/Disclosures";
import { Link } from "react-router-dom";

interface PlaidItem { id: string; institution: string; status: string; error: string | null; last_sync: number | null }

export function Settings() {
  const app = useApp();
  const { mode, email, state, model: m, dispatch, signOut, startDemo, exitDemo, config, toast, reload } = app;
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [stmt, setStmt] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [items, setItems] = useState<PlaidItem[]>([]);
  const [busy, setBusy] = useState("");
  const [buffer, setBuffer] = useState(centsToInput(state.settings.bufferCents));
  const [backup, setBackup] = useState(false);
  const [restore, setRestore] = useState(false);
  const [del, setDel] = useState(false);
  const [connect, setConnect] = useState<null | { itemId?: string }>(null);
  const [disconnect, setDisconnect] = useState<null | { id: string; institution: string }>(null);
  const [pendingRevocations, setPendingRevocations] = useState(0);

  const loadItems = () => mode === "user" && api<{ items: PlaidItem[]; pendingRevocations: number }>("/plaid/status").then((r) => { setItems(r.items); setPendingRevocations(r.pendingRevocations ?? 0); }).catch(() => {});
  useEffect(() => { void loadItems(); }, [mode, config.plaid]); // eslint-disable-line
  useEffect(() => { setBuffer(centsToInput(state.settings.bufferCents)); }, [state.settings.bufferCents]);
  useEffect(() => {
    const id = params.get("reconnect");
    if (id) setConnect({ itemId: id });
  }, [params]); // eslint-disable-line
  useEffect(() => { if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView(); }, []);

  const sync = async (full: boolean) => {
    setBusy(full ? "full" : "sync");
    try {
      const r = await api<{ results: { status: string; added: number }[] }>("/plaid/sync", { full });
      await reload(); await loadItems();
      const added = r.results.reduce((a, b) => a + b.added, 0);
      toast(full ? `Re-downloaded history (${added} transactions checked, no duplicates).` : r.results.some((x) => x.status !== "ok") ? "Some banks need attention." : "Synced.");
    } catch (e) { toast((e as Error).message); } finally { setBusy(""); }
  };

  const accounts = sortAccounts(state.accounts);
  return (
    <>
      <FeatureTip id="settings" />
      <h1>Settings</h1>
      <div className="grid2">
        <div className="stack-l">
          <section className="card stack" aria-labelledby="s-account">
            <h2 id="s-account">My account</h2>
            {mode === "demo" ? (
              <>
                <p className="muted">You're exploring sample data. Nothing is saved.</p>
                <div className="row wrap"><button className="btn btn-primary" onClick={() => { exitDemo(); nav("/signin?tab=up"); }}>Create an account</button><button className="btn btn-ghost" onClick={() => { exitDemo(); nav("/signin"); }}>Leave sample data</button></div>
              </>
            ) : (
              <>
                <div className="row between"><div><div className="label">Email</div><div className="bold">{email}</div></div></div>
                <div className="row wrap">
                  <button className="btn btn-ghost" onClick={async () => { await signOut(); nav("/signin"); }}><I.LogOut size={16} /> Sign out</button>
                  <button className="btn btn-text" onClick={() => { startDemo(); nav("/"); }}>Explore sample data</button>
                </div>
              </>
            )}
          </section>

          <section className="card stack" aria-labelledby="s-accounts">
            <div className="row between wrap"><h2 id="s-accounts">Accounts</h2>
              <div className="row"><button className="btn btn-ghost btn-sm" onClick={() => setAdding(true)}><I.Plus size={16} /> Add</button></div></div>
            <div className="list">
              {accounts.map((a) => (
                <div key={a.id} className="list-item" style={{ cursor: "default" }}>
                  <span className="cat-icon" style={{ background: TYPE_STYLE[a.type].bg, color: "#fff" }}><I.Wallet size={18} /></span>
                  <button className="grow" style={{ background: "none", border: 0, textAlign: "left", padding: 0, cursor: "pointer" }} onClick={() => setEditId(a.id)}>
                    <div className="bold ellipsis">{a.name}{a.mask ? ` ··${a.mask}` : ""}</div>
                    <div className="small muted">{TYPE_STYLE[a.type].label} · {fmtMoney(m.balances.byId[a.id] ?? 0)}{a.source === "plaid" ? " · synced" : a.source === "manual" ? " · by hand" : ""}</div>
                  </button>
                  {a.type === "checking" || a.type === "savings" || a.type === "cash" ? (
                    <label className="row small bold muted" style={{ gap: 6 }}>Spendable <Toggle on={a.spendable} label={`${a.name} counts as spendable cash`} onChange={(v) => dispatch({ type: "updateAccount", id: a.id, patch: { spendable: v } })} /></label>
                  ) : <span className="tiny faint">Never spendable</span>}
                </div>
              ))}
              {!accounts.length && <p className="muted small">No accounts yet.</p>}
            </div>
            <p className="small muted">Spendable accounts count toward Safe to spend. Checking is on by default, savings off. Credit cards, loans and investments never count.</p>
            {mode === "user" && config.plaid && (
              <div className="stack">
                <div className="label">Bank connections</div>
                {items.map((it) => (
                  <div key={it.id} className="row between wrap">
                    <div><div className="bold">{it.institution}</div><div className="small muted">{it.status === "ok" ? (it.last_sync ? `Synced ${new Date(it.last_sync).toLocaleString()}` : "Connected") : it.status === "login_required" ? "Needs you to log in again" : it.error ?? "Error"}</div></div>
                    <div className="row">
                      {it.status !== "ok" && it.status !== "removing" && <button className="btn btn-primary btn-sm" onClick={() => setConnect({ itemId: it.id })}>Reconnect</button>}
                      <button className="btn btn-text btn-sm" onClick={() => setDisconnect({ id: it.id, institution: it.institution })}>Disconnect</button>
                    </div>
                  </div>
                ))}
                <div className="row wrap">
                  <button className="btn btn-primary btn-sm" onClick={() => setConnect({})}><I.Landmark size={16} /> Connect a bank</button>
                  {items.length > 0 && <>
                    <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => sync(false)}><I.RefreshCw size={16} className={busy === "sync" ? "spin" : ""} /> Sync now</button>
                    <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => sync(true)}><I.History size={16} /> {busy === "full" ? "Re-downloading…" : "Re-download all history"}</button>
                  </>}
                </div>
                <p className="tiny muted">Re-downloading is safe to run any number of times; it never creates duplicates.</p>
                {pendingRevocations > 0 && (
                  <div className="warnbox" role="status"><I.TriangleAlert size={18} />
                    <span className="grow">{pendingRevocations} disconnected bank{pendingRevocations > 1 ? "s are" : " is"} waiting for Plaid to confirm BurnRate's access is revoked. BurnRate retries automatically.</span>
                    <button className="btn btn-ghost btn-sm" onClick={async () => { try { const r = await api<{ revoked: number; pending: number }>("/plaid/revocations/retry", {}); setPendingRevocations(r.pending); toast(r.pending ? "Still waiting on Plaid. We'll keep retrying." : "Plaid confirmed. All revoked."); } catch (e) { toast((e as Error).message); } }}>Retry now</button>
                  </div>
                )}
              </div>
            )}
            {mode === "user" && !config.plaid && <p className="tiny muted">Bank connections need Plaid keys on the server (see README). You can still add accounts by hand and import CSVs.</p>}
          </section>

          <section className="card stack" aria-labelledby="s-import">
            <h2 id="s-import">Import statements</h2>
            <p className="small muted">Bring in PDF statements or CSV downloads from your bank. BurnRate finds your bills and subscriptions in them. Importing the same file twice doesn't duplicate anything.</p>
            <div className="row wrap">
              <button className="btn btn-ghost btn-sm" onClick={() => setStmt(true)}><I.FileText size={16} /> PDF statements</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setImporting(true)}><I.Upload size={16} /> CSV file</button>
            </div>
            {state.imports.slice(0, 4).map((r) => <div key={r.id} className="small muted">{r.fileName} → {state.accounts.find((a) => a.id === r.accountId)?.name}: {r.added} added, {r.skipped} skipped · {new Date(r.at).toLocaleDateString()}</div>)}
          </section>
        </div>

        <div className="stack-l">
          <Security />

          <section className="card stack" id="planning" aria-labelledby="s-plan">
            <h2 id="s-plan">Planning & display</h2>
            <Field label="Safety buffer" hint="A cushion Safe to spend always keeps aside.">
              <div className="row"><div className="grow"><MoneyInput value={buffer} onChange={setBuffer} /></div><button className="btn btn-ghost" disabled={toCents(buffer) === null || toCents(buffer) === state.settings.bufferCents} onClick={() => { dispatch({ type: "updateSettings", patch: { bufferCents: toCents(buffer)! } }); toast("Buffer saved."); }}>Save</button></div>
            </Field>
            <Field label="Runway target date" hint="e.g. the end of your semester.">
              <input type="date" className="input" value={m.runwayTarget} min={m.today} onChange={(e) => e.target.value && dispatch({ type: "updateSettings", patch: { runwayTarget: e.target.value } })} />
            </Field>
            <Field label="Home page opens on" hint="The card shown in the middle when you open BurnRate.">
              <select className="input" value={state.settings.defaultCard && state.accounts.some((a) => a.id === state.settings.defaultCard) ? state.settings.defaultCard : "all"}
                onChange={(e) => { dispatch({ type: "updateSettings", patch: { defaultCard: e.target.value } }); toast("Home will open on that card."); }}>
                <option value="all">All accounts</option>
                {accounts.filter((a) => !a.closed).map((a) => <option key={a.id} value={a.id}>{a.name}{a.mask ? ` ··${a.mask}` : ""}</option>)}
              </select>
            </Field>
            <Field label="Appearance">
              <Seg label="Appearance" value={state.settings.theme} onChange={(v) => dispatch({ type: "updateSettings", patch: { theme: v } })} options={[{ v: "system", label: "Auto" }, { v: "light", label: "Light" }, { v: "dark", label: "Dark" }]} />
            </Field>
          </section>

          <TutorialsSection />

          <section className="card stack" aria-labelledby="s-rules">
            <h2 id="s-rules">Category rules</h2>
            {state.rules.length === 0 ? <p className="small muted">When you pick "Always for this merchant", the rule shows up here.</p> : (
              <div className="list">{state.rules.map((r) => (
                <div key={r.id} className="list-item" style={{ cursor: "default" }}>
                  <CatIcon id={r.category} size={32} /><div className="grow"><b>{r.merchant}</b> → {CAT[r.category].name}<div className="tiny muted">Learned {fmtDate(r.createdAt.slice(0, 10))}</div></div>
                  <button className="icon-btn" aria-label={`Delete rule for ${r.merchant}`} onClick={() => { dispatch({ type: "deleteRule", id: r.id }); toast("Rule deleted. Transactions you set one by one keep their category."); }}><I.Trash2 size={16} /></button>
                </div>
              ))}</div>
            )}
          </section>

          <section className="card stack" aria-labelledby="s-data">
            <h2 id="s-data">My data</h2>
            <div className="row wrap">
              <button className="btn btn-ghost btn-sm" onClick={() => setBackup(true)}><I.Download size={16} /> Back up</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setRestore(true)}><I.Upload size={16} /> Restore</button>
            </div>
            {mode === "user" && <button className="btn btn-text btn-sm" style={{ alignSelf: "flex-start", color: "#B3261E" }} onClick={() => setDel(true)}><I.Trash2 size={16} /> Delete my account</button>}
          </section>

          <AiSection />

          <section className="card stack" aria-labelledby="s-privacy">
            <h2 id="s-privacy">Privacy & help</h2>
            <div className="row wrap">
              <Link to="/privacy" className="btn btn-ghost btn-sm"><I.ShieldCheck size={16} /> How your data is handled</Link>
              {config.termsUrl && <a href={config.termsUrl} className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer"><I.FileText size={16} /> Terms</a>}
              {config.supportEmail && <a href={`mailto:${config.supportEmail}`} className="btn btn-ghost btn-sm"><I.Send size={16} /> Contact support</a>}
            </div>
          </section>
        </div>
      </div>
      {adding && <AddAccountSheet onClose={() => setAdding(false)} />}
      {importing && <ImportCsvSheet onClose={() => setImporting(false)} />}
      {stmt && <StatementImportSheet onClose={() => setStmt(false)} />}
      {editId && <EditAccountSheet id={editId} onClose={() => setEditId(null)} />}
      {backup && <BackupSheet onClose={() => setBackup(false)} />}
      {restore && <RestoreSheet onClose={() => setRestore(false)} />}
      {del && <DeleteAccountSheet onClose={() => setDel(false)} />}
      {connect && <ConnectBankSheet itemId={connect.itemId} onClose={() => setConnect(null)} onDone={async (msg) => { await reload(); await loadItems(); toast(msg); }} onError={toast} />}
      {disconnect && <DisconnectSheet item={disconnect} onClose={() => setDisconnect(null)} onDone={async () => { await reload(); await loadItems(); }} />}
    </>
  );
}

function Security() {
  const { mode, state, dispatch, passkeys, refreshMe, toast } = useApp();
  const [list, setList] = useState<{ id: string; name: string; created_at: string }[]>([]);
  const [err, setErr] = useState("");
  const lock = state.settings.lock;
  const load = () => mode === "user" && api<{ passkeys: typeof list }>("/auth/passkeys").then((r) => setList(r.passkeys)).catch(() => {});
  useEffect(() => { void load(); }, [mode, passkeys]); // eslint-disable-line
  const add = async () => {
    setErr("");
    try {
      const opts = await api<Parameters<typeof startRegistration>[0]["optionsJSON"]>("/auth/passkey/register-options", {});
      const response = await startRegistration({ optionsJSON: opts });
      await api("/auth/passkey/register", { response, name: navigator.platform || "This device" });
      await refreshMe(); await load();
      toast("Passkey added. You can unlock with it now.");
    } catch (e) { setErr((e as Error).name === "NotAllowedError" ? "Passkey setup was cancelled." : (e as Error).message); }
  };
  const disabled = mode !== "user";
  return (
    <section className="card stack" aria-labelledby="s-sec">
      <h2 id="s-sec">Security</h2>
      {disabled && <p className="small muted">Sign in to use the lock and passkeys.</p>}
      <div className="row between"><div><div className="bold">Lock after inactivity</div><div className="small muted">Hides your balances and asks for your password again.</div></div>
        <Toggle on={lock.enabled} disabled={disabled} label="Lock after inactivity" onChange={(v) => dispatch({ type: "updateSettings", patch: { lock: { ...lock, enabled: v } } })} /></div>
      {lock.enabled && <Seg label="Lock after" value={String(lock.delaySec) as "0" | "60" | "300"} onChange={(v) => dispatch({ type: "updateSettings", patch: { lock: { ...lock, delaySec: Number(v) as 0 | 60 | 300 } } })}
        options={[{ v: "0", label: "Immediately" }, { v: "60", label: "1 minute" }, { v: "300", label: "5 minutes" }]} />}
      {lock.enabled && lock.delaySec === 0 && <p className="tiny muted">"Immediately" locks as soon as you switch away from the tab.</p>}
      <p className="tiny muted">After 5 wrong passwords you'll have to wait before trying again, and the wait gets longer each time.</p>
      <hr className="divider" />
      <div className="row between"><div><div className="bold">Quick unlock with a passkey</div><div className="small muted">Face ID, Touch ID, fingerprint or your device PIN.</div></div>
        <button className="btn btn-ghost btn-sm" disabled={disabled || !browserSupportsWebAuthn()} onClick={add}><I.Fingerprint size={16} /> Add</button></div>
      {err && <div className="error">{err}</div>}
      {list.map((p) => <div key={p.id} className="row between small"><span><I.KeyRound size={14} /> {p.name} · added {new Date(p.created_at).toLocaleDateString()}</span><button className="btn btn-text btn-sm" onClick={async () => { await api(`/auth/passkeys/${encodeURIComponent(p.id)}`, undefined, "DELETE"); await refreshMe(); await load(); }}>Remove</button></div>)}
    </section>
  );
}

// ---------- backup / restore ----------
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(u)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function keyFrom(kind: "password" | "account", secret: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (kind === "account") return crypto.subtle.importKey("raw", unb64(secret), "AES-GCM", false, ["encrypt", "decrypt"]);
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: 310000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
interface BackupFile { format: "burnrate-backup"; v: 1; kdf: "password" | "account"; salt: string; iv: string; data: string; createdAt: string }

function BackupSheet({ onClose }: { onClose: () => void }) {
  const { state, mode, toast } = useApp();
  const [pw, setPw] = useState(""), [pw2, setPw2] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const needPw = mode !== "user";
  const ok = pw ? pw.length >= 6 && pw === pw2 : !needPw;
  const go = async () => {
    setBusy(true); setErr("");
    try {
      const kdf = pw ? "password" : "account";
      const secret = pw || (await api<{ key: string }>("/backup-key")).key;
      const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
      const key = await keyFrom(kdf, secret, salt);
      const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(state)));
      const file: BackupFile = { format: "burnrate-backup", v: 1, kdf, salt: b64(salt), iv: b64(iv), data: b64(data), createdAt: new Date().toISOString() };
      const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: "application/json" }));
      const a = document.createElement("a"); a.href = url; a.download = `burnrate-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Backup downloaded."); onClose();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title="Back up my data" onClose={onClose}>
      <div className="stack">
        <p className="small muted">Downloads an encrypted file with your accounts, transactions, splits, budgets and settings. Bank connections aren't included.</p>
        <Field label={needPw ? "Password" : "Password (optional)"}><input type="password" className="input" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        {pw && <Field label="Confirm password"><input type="password" className="input" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>}
        {!pw && !needPw && <div className="warnbox"><I.TriangleAlert size={18} /><span>Without a password, the file is locked to this BurnRate account: you can only restore it while signed in here, and it can't be opened if this account is deleted.</span></div>}
        {pw && <p className="tiny muted">BurnRate can't recover this password. Without it the backup can't be opened.</p>}
        {err && <div className="error">{err}</div>}
        <button className="btn btn-primary" disabled={!ok || busy} onClick={go}>{busy ? "Encrypting…" : "Download backup"}</button>
      </div>
    </Sheet>
  );
}

function RestoreSheet({ onClose }: { onClose: () => void }) {
  const { state, mode, dispatch, toast } = useApp();
  const [file, setFile] = useState<BackupFile | null>(null);
  const [pw, setPw] = useState("");
  const [restored, setRestored] = useState<AppState | null>(null);
  const [err, setErr] = useState("");
  const decrypt = async () => {
    if (!file) return;
    setErr("");
    try {
      const secret = file.kdf === "password" ? pw : mode === "user" ? (await api<{ key: string }>("/backup-key")).key : "";
      if (!secret) throw new Error("This backup is locked to an account. Sign in to that account to restore it.");
      const key = await keyFrom(file.kdf, secret, unb64(file.salt));
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(file.iv) }, key, unb64(file.data));
      const s = JSON.parse(dec.decode(plain)) as AppState;
      if (s.schema !== 1 || !Array.isArray(s.txns)) throw new Error("This doesn't look like a BurnRate backup.");
      setRestored({ ...emptyState(), ...s });
    } catch (e) { setErr((e as Error).name === "OperationError" ? (file.kdf === "password" ? "Wrong password." : "This backup belongs to a different account.") : (e as Error).message); }
  };
  const summary = (s: AppState) => `${s.accounts.length} accounts, ${s.txns.length} transactions, ${s.splits.length} splits, ${Object.keys(s.budgets).length} budgets, ${s.rules.length} rules`;
  return (
    <Sheet title="Restore from a backup" onClose={onClose}>
      <div className="stack">
        {!restored ? <>
          <input className="input" type="file" accept=".json,application/json" onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; try { const j = JSON.parse(await f.text()); if (j.format !== "burnrate-backup") throw 0; setFile(j); setErr(""); } catch { setErr("That isn't a BurnRate backup file."); } }} />
          {file?.kdf === "password" && <Field label="Backup password"><input type="password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>}
          {file && <p className="small muted">Made {new Date(file.createdAt).toLocaleString()}.</p>}
          {err && <div className="error">{err}</div>}
          <button className="btn btn-primary" disabled={!file || (file.kdf === "password" && !pw)} onClick={decrypt}>Open backup</button>
        </> : <>
          <div className="warnbox"><I.TriangleAlert size={18} /><div><b>This will replace everything you have now.</b><div className="small">Now: {summary(state)}.</div><div className="small">Backup: {summary(restored)}.</div></div></div>
          <div className="row"><button className="btn btn-ghost" onClick={() => setRestored(null)}>Cancel</button><button className="btn btn-danger grow" onClick={() => { dispatch({ type: "replaceState", state: restored }); toast("Restored."); onClose(); }}>Replace my data</button></div>
        </>}
      </div>
    </Sheet>
  );
}

function TutorialsSection() {
  const { toast } = useApp();
  const { tips, setOff, replayWelcome, resetTips } = useTips();
  return (
    <section className="card stack" aria-labelledby="s-tips">
      <h2 id="s-tips">Tutorials</h2>
      <div className="row between">
        <div><div className="bold">Feature tips</div><div className="small muted">A short tip the first time you open each part of BurnRate.</div></div>
        <Toggle label="Feature tips" on={!tips.off} onChange={(on) => setOff(!on)} />
      </div>
      <div className="row wrap">
        <button className="btn btn-ghost btn-sm" onClick={replayWelcome}><I.PartyPopper size={16} /> Replay welcome tour</button>
        <button className="btn btn-ghost btn-sm" onClick={() => { resetTips(); toast("Tips will show again as you open each feature."); }}><I.RefreshCw size={16} /> Show all tips again</button>
      </div>
    </section>
  );
}

function AiSection() {
  const { mode, config } = useApp();
  const { consented, agree, withdraw } = useAiConsent();
  const [ask, setAsk] = useState(false);
  if (mode !== "user" || !config.ai) return null;
  return (
    <section className="card stack" aria-labelledby="s-ai">
      <h2 id="s-ai">AI features</h2>
      <div className="row between">
        <div><div className="bold">Coach, receipt reading and statement labelling</div><div className="small muted">{consented ? `On. These send limited data to ${config.aiName ?? "the AI provider"}.` : "Off. Nothing is sent to an AI provider."} <Link to="/privacy#ai">What's sent</Link></div></div>
        <Toggle label="AI features" on={consented} onChange={(on) => (on ? setAsk(true) : withdraw())} />
      </div>
      {ask && <Sheet title="AI features" onClose={() => setAsk(false)}><AiDisclosure compact onAgree={() => { agree(); setAsk(false); }} /></Sheet>}
    </section>
  );
}
