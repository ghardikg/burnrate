// Plain-language disclosures shown before bank connection and first AI use, and the
// disconnect / delete-account confirmations. Every statement here describes what the code
// actually does; keep them in sync with server/plaid.ts, server/coach*.ts and server/deletion.ts.

import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useApp } from "../store";
import { api, ApiError } from "../api";
import { Icons as I, Sheet, Field } from "../ui";
import { openPlaid } from "../pages/Accounts";

/** Whether the person has agreed to AI features (the server checks the same setting). */
export function useAiConsent() {
  const { state, dispatch, mode } = useApp();
  return {
    consented: mode === "demo" || !!state.settings.aiConsentAt,
    agree: () => dispatch({ type: "updateSettings", patch: { aiConsentAt: new Date().toISOString() } }),
    withdraw: () => dispatch({ type: "updateSettings", patch: { aiConsentAt: null } }),
  };
}

export function AiDisclosure({ onAgree, compact }: { onAgree: () => void; compact?: boolean }) {
  const { config } = useApp();
  const provider = config.aiName ?? "the AI provider";
  return (
    <div className="stack" role="region" aria-labelledby="ai-disclosure-title">
      <h2 id="ai-disclosure-title">{compact ? "Before using AI" : "Before you chat"}</h2>
      <p className="small">AI features send some of your data from BurnRate's server to <b>{provider}</b>, the AI service this BurnRate server uses:</p>
      <ul className="small">
        <li><b>Coach:</b> your question, earlier messages in the same chat, and only the figures it looks up to answer, such as a category total for a date range, your safe-to-spend estimate, or up to 20 transactions (date, merchant, category, amount).</li>
        <li><b>Receipt reading:</b> the photo you choose.</li>
        <li><b>Statement labelling:</b> the statement's text, with account, card and other long numbers removed first.</li>
      </ul>
      <p className="small">Never sent: your bank login, bank access tokens, full account or card numbers, or your email address.</p>
      <p className="small muted">How long {provider} keeps what it receives, and whether it's used to train models, is set by {provider}'s own terms, not by BurnRate. Answers are general guidance, not financial advice, and can be wrong. Everything else in BurnRate works without AI. You can turn this off again in Settings.</p>
      <div className="row wrap">
        <button className="btn btn-primary" onClick={onAgree}>I understand, turn on AI</button>
        <Link to="/privacy" className="btn btn-ghost">Privacy details</Link>
      </div>
    </div>
  );
}

/** Explains what connecting a bank shares, then opens Plaid Link. */
export function ConnectBankSheet({ itemId, onClose, onDone, onError }: { itemId?: string; onClose: () => void; onDone: (msg: string) => void | Promise<void>; onError: (msg: string) => void }) {
  const { dispatch, state } = useApp();
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    if (!state.settings.bankDisclosureAt) dispatch({ type: "updateSettings", patch: { bankDisclosureAt: new Date().toISOString() } });
    await openPlaid({ itemId, onDone: async (m) => { await onDone(m); onClose(); }, onError: (m) => { setBusy(false); onError(m); } });
    setBusy(false);
  };
  return (
    <Sheet title={itemId ? "Reconnect your bank" : "Connect a bank"} onClose={onClose}>
      <div className="stack">
        <p className="small">BurnRate uses <b>Plaid</b> to connect to your bank. You sign in inside Plaid's window; BurnRate never sees your bank username or password.</p>
        <ul className="small">
          <li><b>What BurnRate receives:</b> account names and types, the last 4 digits, balances, up to 2 years of transactions, and for credit cards the statement balance, due date, minimum payment and APR.</li>
          <li><b>Where it's kept:</b> in BurnRate's database. The Plaid access token is encrypted and only used by BurnRate's server.</li>
          <li><b>Updates:</b> BurnRate syncs new transactions automatically and when you tap Sync.</li>
          <li><b>Stopping:</b> Settings → Disconnect stops syncing, asks Plaid to revoke BurnRate's access, and removes that bank's accounts and transactions from BurnRate.</li>
        </ul>
        <p className="small muted">Plaid's own handling of your data is described in <a href="https://plaid.com/legal/#end-user-privacy-policy" target="_blank" rel="noreferrer">Plaid's End User Privacy Policy</a>. See also <Link to="/privacy">how BurnRate handles your data</Link>.</p>
        <button className="btn btn-primary" onClick={go} disabled={busy}><I.Landmark size={18} /> {busy ? "Opening Plaid…" : "Continue to Plaid"}</button>
      </div>
    </Sheet>
  );
}

export function DisconnectSheet({ item, onClose, onDone }: { item: { id: string; institution: string }; onClose: () => void; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<null | "revoked" | "pending">(null);
  const [err, setErr] = useState("");
  const go = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api<{ revoked: boolean }>("/plaid/remove", { itemId: item.id });
      setResult(r.revoked ? "revoked" : "pending");
      await onDone();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Sheet title={`Disconnect ${item.institution}`} onClose={onClose}>
      <div className="stack" aria-live="polite">
        {!result && <>
          <p className="small">Disconnecting will:</p>
          <ul className="small">
            <li>stop syncing this bank right away,</li>
            <li>ask Plaid to revoke BurnRate's access to it (Plaid's /item/remove),</li>
            <li>remove this bank's accounts and their transactions from BurnRate, including any categories, notes and splits on them.</li>
          </ul>
          <p className="small muted">It doesn't close or change anything at your bank. Backups you've downloaded stay on your device. You can connect the bank again later.</p>
          {err && <div className="error" role="alert">{err}</div>}
          <button className="btn btn-danger" onClick={go} disabled={busy}>{busy ? "Disconnecting…" : "Disconnect"}</button>
        </>}
        {result === "revoked" && <div className="notice" role="status"><I.CircleCheck size={18} /> Disconnected. Plaid confirmed BurnRate's access to {item.institution} is revoked, and its data is removed from BurnRate.</div>}
        {result === "pending" && <div className="warnbox" role="status"><I.TriangleAlert size={18} /><span>Syncing has stopped and {item.institution}'s data is removed from BurnRate, but <b>Plaid hasn't confirmed the revocation yet</b>. BurnRate will keep retrying automatically; you can also retry from Settings → Accounts.</span></div>}
        {result && <button className="btn btn-ghost" onClick={onClose}>Done</button>}
      </div>
    </Sheet>
  );
}

export function DeleteAccountSheet({ onClose }: { onClose: () => void }) {
  const { signOut } = useApp();
  const nav = useNavigate();
  const [text, setText] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState<null | { queued: number }>(null);
  const go = async () => {
    setBusy(true); setErr("");
    try {
      const r = await api<{ bankRevocations: { revoked: number; queued: number } }>("/account/delete", { confirm: text, password: pw });
      localStorage.removeItem("br_last_email");
      setDone({ queued: r.bankRevocations.queued });
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Couldn't reach BurnRate. Nothing was deleted; try again.");
    } finally { setBusy(false); }
  };
  const finish = async () => { await signOut().catch(() => {}); nav("/signin"); };
  if (done) return (
    <Sheet title="Account deleted" onClose={finish}>
      <div className="stack" role="status">
        <p>Your account and everything stored with it have been deleted from BurnRate's database, and you're signed out.</p>
        {done.queued > 0 && <p className="small"><b>{done.queued} bank connection{done.queued > 1 ? "s" : ""}</b> couldn't be revoked at Plaid just now. BurnRate keeps only the encrypted access token needed to retry, and retries automatically until Plaid confirms; nothing else about you is kept.</p>}
        <p className="small muted">Copies of the database made by the hosting provider's automatic backups can still contain your data until those backups expire.</p>
        <button className="btn btn-primary" onClick={finish}>OK</button>
      </div>
    </Sheet>
  );
  return (
    <Sheet title="Delete my account" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); if (text === "DELETE" && pw && !busy) void go(); }}>
        <p className="small">Deleting your account:</p>
        <ul className="small">
          <li>stops syncing and asks Plaid to revoke BurnRate's access to every connected bank,</li>
          <li>deletes your sign-in, and every account, transaction, category rule, budget, split, chat, imported statement record and setting BurnRate has for you,</li>
          <li>signs you out everywhere. It can't be undone.</li>
        </ul>
        <p className="small muted">Want a copy first? Make a backup with a password before deleting. Copies in the hosting provider's automatic database backups remain until those backups expire.</p>
        <Field label="Your password" htmlFor="del-pw" hint="We ask again to make sure it's you.">
          <input id="del-pw" className="input" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required />
        </Field>
        <Field label="Type DELETE to confirm" htmlFor="del-confirm">
          <input id="del-confirm" className="input" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" required />
        </Field>
        {err && <div className="error" role="alert">{err}</div>}
        <button type="submit" className="btn btn-danger" disabled={text !== "DELETE" || !pw || busy}>{busy ? "Deleting…" : "Delete everything"}</button>
      </form>
    </Sheet>
  );
}
