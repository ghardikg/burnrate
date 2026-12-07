import { useEffect, useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import { useApp } from "../store";
import { api, ApiError } from "../api";
import { Flame, Icons as I } from "../ui";

export function LockScreen() {
  const { email, passkeys, unlocked, signOut } = useApp();
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState("");
  const [wait, setWait] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const fail = (e: unknown) => {
    if (e instanceof ApiError) { setErr(e.message); if (typeof e.data.wait === "number") setWait(e.data.wait); if (e.status === 401 && /sign in/i.test(e.message)) void signOut(); }
    else setErr((e as Error).message || "Couldn't unlock.");
  };
  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    setBusy(true); setErr("");
    try { await api("/auth/unlock", { password: pw }); await unlocked(); } catch (e) { fail(e); } finally { setBusy(false); setPw(""); }
  };
  const passkey = async () => {
    setBusy(true); setErr("");
    try {
      const opts = await api<Parameters<typeof startAuthentication>[0]["optionsJSON"]>("/auth/passkey/unlock-options", {});
      const response = await startAuthentication({ optionsJSON: opts });
      await api("/auth/passkey/unlock", { response });
      await unlocked();
    } catch (e) { if ((e as Error).name === "NotAllowedError") setErr("Passkey cancelled."); else fail(e); } finally { setBusy(false); }
  };

  return (
    <div className="lock-screen">
      <form className="card stack" style={{ width: "100%", maxWidth: 400 }} onSubmit={submit}>
        <div className="row" style={{ justifyContent: "center" }}><span className="logo-flame" style={{ width: 52, height: 52, borderRadius: 16 }}><Flame size={30} /></span></div>
        <div className="center">
          <h2>BurnRate is locked</h2>
          <p className="muted small" style={{ marginTop: 4 }}>Your balances are hidden. Enter the password for <b>{email}</b>.</p>
        </div>
        {err && <div className="error" role="alert">{err}{wait > 0 && ` (${wait}s)`}</div>}
        <div className="input-wrap">
          <input className="input" type={show ? "text" : "password"} autoComplete="current-password" placeholder="Password" aria-label="Password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
          <button type="button" className="peek" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}>{show ? <I.EyeOff size={18} /> : <I.Eye size={18} />}</button>
        </div>
        <button className="btn btn-primary btn-block" disabled={!pw || busy || wait > 0}>{wait > 0 ? `Try again in ${wait}s` : "Unlock"}</button>
        {passkeys > 0 && <button type="button" className="btn btn-ghost btn-block" onClick={passkey} disabled={busy}><I.Fingerprint size={18} /> Unlock with passkey</button>}
        <button type="button" className="btn btn-text" onClick={() => signOut()}>Not you? Sign in with a different account</button>
      </form>
    </div>
  );
}
