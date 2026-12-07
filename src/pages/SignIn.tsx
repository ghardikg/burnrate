import { useEffect, useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { useApp, lastEmail } from "../store";
import { api, ApiError } from "../api";
import { Icons as I, Logo, Flame } from "../ui";
import { ThemeToggle } from "../Layout";

function DevLink({ link }: { link?: string }) {
  if (!link) return null;
  return <div className="small muted">No mail server is set up (development). <a href={link}>Open the link here</a>.</div>;
}

export function SignIn() {
  const { signedIn, startDemo } = useApp();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<"in" | "up">(params.get("tab") === "up" ? "up" : "in");
  const [email, setEmail] = useState(lastEmail());
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState(params.get("confirm") === "ok" ? "Email confirmed. Sign in to get started." : params.get("confirm") === "expired" ? "" : "");
  const [devLink, setDevLink] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [forgot, setForgot] = useState(false);

  useEffect(() => {
    // Supabase confirm links come back with tokens or an error in the URL hash: read it, then clear it.
    if (!location.hash) return;
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get("error_code")) setErr(h.get("error_code") === "otp_expired" ? "That link has expired. Sign in to get a new one." : h.get("error_description") ?? "That link didn't work.");
    history.replaceState(null, "", location.pathname + location.search);
  }, []);
  useEffect(() => { if (params.get("confirm") === "expired") setErr("That confirmation link has expired. Sign in to get a new one."); }, [params]);
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(t); }, [wait]);
  useEffect(() => { setErr(""); setMsg((m) => (m.startsWith("Email confirmed") ? m : "")); setDevLink(undefined); }, [tab]);

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const lenOk = pw.length >= 8, matchOk = pw.length > 0 && pw === pw2;
  const canSubmit = forgot ? emailOk : tab === "in" ? emailOk && pw.length > 0 && wait <= 0 : emailOk && lenOk && matchOk;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true); setErr(""); setMsg(""); setDevLink(undefined);
    try {
      if (forgot) {
        const r = await api<{ message: string; devLink?: string }>("/auth/forgot", { email });
        setMsg(r.message); setDevLink(r.devLink);
      } else if (tab === "in") {
        const r = await api<{ email: string }>("/auth/signin", { email, password: pw });
        await signedIn(r.email);
        nav("/");
      } else {
        const r = await api<{ message: string; devLink?: string }>("/auth/signup", { email, password: pw });
        localStorage.setItem("br_last_email", email.trim().toLowerCase());
        setMsg(r.message); setDevLink(r.devLink); setTab("in"); setPw(""); setPw2("");
        setTimeout(() => { setMsg(r.message); setDevLink(r.devLink); });
      }
    } catch (ex) {
      if (ex instanceof ApiError) { setErr(ex.message); setDevLink(ex.data.devLink as string | undefined); if (typeof ex.data.wait === "number") setWait(ex.data.wait); }
      else setErr("Couldn't reach BurnRate. Check your connection.");
    } finally { setBusy(false); }
  };

  return (
    <div className="auth">
      <section className="auth-hero">
        <div className="auth-inner">
          <div className="row between"><Logo to="/signin" /><ThemeToggle /></div>
          <h1>Know where every dollar goes.</h1>
          <p style={{ maxWidth: 460, opacity: 0.92, fontWeight: 700 }}>Rent, roommates, paychecks and that one credit card, all in one calm place.</p>
          <div className="preview-cards" aria-hidden>
            <div className="pcard" style={{ right: 210, top: 10, transform: "rotate(-6deg)" }}>
              <div className="label">Safe to spend</div><div className="v pos">$1,284</div><div className="small muted">until Friday's paycheck</div>
            </div>
            <div className="pcard" style={{ right: 0, top: 60, transform: "rotate(5deg)" }}>
              <div className="label">Subscriptions</div><div className="v">$42.97<span className="small muted">/mo</span></div><div className="small muted">4 active</div>
            </div>
          </div>
        </div>
      </section>
      <div className="auth-body">
        <form className="card stack" onSubmit={submit} noValidate>
          {!forgot ? (
            <div className="seg" role="tablist" style={{ alignSelf: "stretch", display: "flex" }}>
              <button type="button" role="tab" aria-selected={tab === "in"} className={tab === "in" ? "on" : ""} style={{ flex: 1 }} onClick={() => setTab("in")}>Sign in</button>
              <button type="button" role="tab" aria-selected={tab === "up"} className={tab === "up" ? "on" : ""} style={{ flex: 1 }} onClick={() => setTab("up")}>Create account</button>
            </div>
          ) : <h2>Reset your password</h2>}
          {err && <div className="error" role="alert">{err}{wait > 0 && ` (${wait}s)`}</div>}
          {msg && <div className="notice" role="status">{msg}</div>}
          <DevLink link={devLink} />
          <label className="field"><span>Email</span>
            <input className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@school.edu" />
          </label>
          {!forgot && (
            <label className="field"><span>Password</span>
              <div className="input-wrap">
                <input className="input" type={show ? "text" : "password"} autoComplete={tab === "in" ? "current-password" : "new-password"} value={pw} onChange={(e) => setPw(e.target.value)} />
                <button type="button" className="peek" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}>{show ? <I.EyeOff size={18} /> : <I.Eye size={18} />}</button>
              </div>
            </label>
          )}
          {!forgot && tab === "up" && (
            <>
              <label className="field"><span>Confirm password</span>
                <input className="input" type={show ? "text" : "password"} autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
              </label>
              <div className="row wrap" style={{ gap: 16 }} aria-live="polite">
                <span className={"check" + (lenOk ? " ok" : "")}>{lenOk ? <I.CircleCheck size={16} /> : <I.Circle size={16} />} 8+ characters</span>
                <span className={"check" + (matchOk ? " ok" : "")}>{matchOk ? <I.CircleCheck size={16} /> : <I.Circle size={16} />} Passwords match</span>
              </div>
            </>
          )}
          <button className="btn btn-primary btn-block" disabled={!canSubmit || busy}>
            {busy ? "One sec…" : forgot ? "Email me a reset link" : tab === "in" ? (wait > 0 ? `Try again in ${wait}s` : "Sign in") : "Create account"}
          </button>
          {tab === "in" && <button type="button" className="btn btn-text" onClick={() => { setForgot(!forgot); setErr(""); setMsg(""); setDevLink(undefined); }}>{forgot ? "Back to sign in" : "Forgot password?"}</button>}
        </form>
        <div className="stack">
          <button className="card click" onClick={() => { startDemo(); nav("/"); }}>
            <div className="row">
              <span className="cat-icon" style={{ background: "var(--amber-soft)", color: "var(--amber)" }}><I.Sparkles size={20} /></span>
              <div className="grow">
                <h3>Just looking? Explore with sample data</h3>
                <p className="small muted">Opens the whole site with made-up accounts and transactions. No account needed, nothing is saved.</p>
              </div>
              <I.ChevronRight />
            </div>
          </button>
          <div className="row small muted" style={{ padding: "0 8px" }}><I.ShieldCheck size={18} /> Bank logins go through Plaid. BurnRate never sees them. <Link to="/privacy">How your data is handled</Link></div>
          <div className="row small muted" style={{ padding: "0 8px" }}><Flame size={16} /> Made for students: roommates, rent, part-time paychecks and a credit card.</div>
        </div>
      </div>
    </div>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const nav = useNavigate();
  const [pw, setPw] = useState(""), [pw2, setPw2] = useState(""), [err, setErr] = useState(""), [done, setDone] = useState(false), [show, setShow] = useState(false);
  const ok = pw.length >= 8 && pw === pw2;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Local links carry ?token=; Supabase reset emails land here with #access_token=… in the URL.
    const hash = new URLSearchParams(location.hash.slice(1));
    try { await api("/auth/reset", { token: params.get("token"), accessToken: hash.get("access_token"), password: pw }); setDone(true); history.replaceState(null, "", "/reset"); } catch (ex) { setErr((ex as Error).message); }
  };
  return (
    <div className="lock-screen">
      <form className="card stack" style={{ maxWidth: 420, width: "100%" }} onSubmit={submit}>
        <Logo to="/signin" />
        <h2>Choose a new password</h2>
        {err && <div className="error" role="alert">{err}</div>}
        {done ? (
          <>
            <div className="notice">Password updated. Sign in with your new password.</div>
            <button type="button" className="btn btn-primary" onClick={() => nav("/signin")}>Go to sign in</button>
          </>
        ) : (
          <>
            <div className="input-wrap">
              <input className="input" type={show ? "text" : "password"} placeholder="New password" aria-label="New password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
              <button type="button" className="peek" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}>{show ? <I.EyeOff size={18} /> : <I.Eye size={18} />}</button>
            </div>
            <input className="input" type={show ? "text" : "password"} placeholder="Confirm password" aria-label="Confirm password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
            <div className="row" style={{ gap: 16 }}>
              <span className={"check" + (pw.length >= 8 ? " ok" : "")}>{pw.length >= 8 ? <I.CircleCheck size={16} /> : <I.Circle size={16} />} 8+ characters</span>
              <span className={"check" + (pw && pw === pw2 ? " ok" : "")}>{pw && pw === pw2 ? <I.CircleCheck size={16} /> : <I.Circle size={16} />} Passwords match</span>
            </div>
            <button className="btn btn-primary" disabled={!ok}>Save password</button>
          </>
        )}
      </form>
    </div>
  );
}
