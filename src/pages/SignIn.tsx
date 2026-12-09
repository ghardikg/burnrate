import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { useApp, lastEmail } from "../store";
import { api, ApiError } from "../api";
import { Icons as I, Logo, Sheet } from "../ui";
import { ThemeToggle } from "../Layout";

function DevLink({ link }: { link?: string }) {
  if (!link) return null;
  return <div className="small muted">No mail server is set up (development). <a href={link}>Open the link here</a>.</div>;
}

type Tab = "in" | "up";

export function SignIn() {
  const { startDemo, config } = useApp();
  const nav = useNavigate();
  const [params] = useSearchParams();
  // Open the form straight away when arriving from an email link or a ?tab= link.
  const arriving = params.has("tab") || params.has("confirm") || location.hash.includes("error");
  const [auth, setAuth] = useState<Tab | null>(arriving ? (params.get("tab") === "up" ? "up" : "in") : null);
  const close = useCallback(() => setAuth(null), []);
  const demo = () => { startDemo(); nav("/"); };

  return (
    <div className="land">
      <a className="skip" href="#land-main">Skip to content</a>
      <header className="land-nav">
        <Logo to="/signin" />
        <div className="row">
          <span className="theme-toggle-wrap"><ThemeToggle /></span>
          <button className="btn btn-text land-signin" onClick={() => setAuth("in")}>Sign in</button>
          <button className="btn btn-dark" onClick={() => setAuth("up")}>Get started</button>
        </div>
      </header>

      <main id="land-main">
        <section className="land-hero">
          <h1 className="land-h1">Know where every dollar goes.<br /><span>Before it's gone.</span></h1>
          <p className="land-lede">
            Connect your bank or drop in a statement. BurnRate sorts every purchase, splits rent with your roommates,
            and tells you <b>exactly how much is safe to spend</b> before your next paycheck.
          </p>
          <div className="land-ctas">
            <button className="btn btn-dark btn-lg" onClick={() => setAuth("up")}>Create your account <I.ChevronRight size={18} /></button>
            <button className="btn btn-text" onClick={demo}>Try it with sample data</button>
          </div>
          <p className="small muted">No account needed to look around. Nothing in the sample is real.</p>

          <div className="land-stage" aria-hidden>
            <div className="lcard lcard-left">
              <div className="eyebrow"><i className="dot amber" />Coming up</div>
              <MiniRow name="Rent" sub="Fri · Dec 11" amt="$650.00" />
              <MiniRow name="Phone" sub="Sat · Dec 12" amt="$35.00" />
              <MiniRow name="Spotify" sub="Wed · Dec 16" amt="$11.99" />
            </div>
            <div className="lcard lcard-main">
              <div className="eyebrow"><i className="dot green" />Safe to spend</div>
              <div className="lbig pos">$1,126</div>
              <div className="small muted">until your paycheck on Friday</div>
              <div className="lbar"><span style={{ width: "62%" }} /></div>
              <div className="row between small"><span className="muted">3 bills held back</span><b>$84</b></div>
            </div>
            <div className="lcard lcard-right">
              <div className="eyebrow"><i className="dot terra" />Roommates owe you</div>
              <MiniRow name="Maya" sub="Groceries" amt="$23.40" pos />
              <MiniRow name="Jordan" sub="Wi-Fi" amt="$15.00" pos />
              <MiniRow name="Sam" sub="Pizza night" amt="$9.75" pos />
            </div>
          </div>
        </section>

        <section className="land-strip">
          <span>Bank connections through <b>Plaid</b></span><span>PDF &amp; CSV statements</span><span>Phone and desktop</span><span>Light and dark mode</span>
        </section>

        <section className="land-stats">
          <Stat n="2 yrs" top="pulled in" sub="of transactions when you connect a bank" />
          <Stat n="1,000" top="runs of" sub="your month behind every shortfall forecast" />
          <Stat n="0" top="ads" sub="trackers, analytics or data sales" />
          <Stat n="0" top="bank passwords" sub="ever seen by BurnRate" />
        </section>

        <Feature eyebrow="Safe to spend" title={<>One number you can<br />actually trust</>}
          text="Most budgeting apps show a balance. BurnRate shows what's left after the bills that hit before payday, and every line that went into it."
          points={["Counts down to your next paycheck, not the end of the month", "Shows the bills it held back and the buffer it kept", "Says when a balance is out of date instead of guessing"]}>
          <div className="lpanel">
            <div className="lpanel-card">
              <div className="row between"><span className="muted">Spendable cash</span><b>$1,309.31</b></div>
              <div className="row between small"><span className="muted">– City Power &amp; Light</span><span>–$56.26</span></div>
              <div className="row between small"><span className="muted">– Netflix</span><span>–$15.49</span></div>
              <div className="row between small"><span className="muted">– Spotify</span><span>–$11.99</span></div>
              <div className="row between small"><span className="muted">– Safety buffer</span><span>–$100.00</span></div>
              <hr />
              <div className="row between"><b>Safe to spend</b><b className="pos">$1,125.57</b></div>
            </div>
          </div>
        </Feature>

        <Feature flip eyebrow="Splits" title={<>Rent and groceries,<br />split without the math</>}
          text="Mark a purchase as shared and BurnRate keeps a running tab with each roommate, so your spending only counts your half."
          points={["Split evenly or by custom amounts", "See who owes what at a glance", "Spots it when a friend pays you back"]}>
          <div className="lpanel">
            <div className="lpanel-card">
              <div className="small bold muted">Olive &amp; Vine Bistro · $27.00</div>
              <div className="lsplit"><span>You</span><b>$13.50</b></div>
              <div className="lsplit"><span>Maya</span><b>$13.50</b></div>
              <div className="tag-pill">Maya owes you $13.50</div>
            </div>
          </div>
        </Feature>

        <Feature eyebrow="Forecast" title={<>See a short month<br />coming early</>}
          text="BurnRate plays your month out a thousand times using how you actually spend, then tells you the chance you'll run short before payday."
          points={["Bills calendar with paychecks and due dates", "\"What if\" for a trip, a concert or a new laptop", "Credit-card payoff plans that show the interest"]}>
          <div className="lpanel">
            <div className="lpanel-card">
              <div className="small bold muted">Chance of running short this month</div>
              <div className="lbig pos" style={{ fontSize: 44 }}>4%</div>
              <svg viewBox="0 0 240 70" className="lchart" role="img" aria-label="Forecast band staying above zero">
                <path d="M0 18 L60 24 L120 34 L180 40 L240 46 L240 62 L180 56 L120 50 L60 38 L0 22 Z" className="band" />
                <path d="M0 20 L60 31 L120 42 L180 48 L240 54" className="line" />
                <line x1="0" x2="240" y1="66" y2="66" className="zero" />
              </svg>
            </div>
          </div>
        </Feature>

        <Feature flip eyebrow="Coach" title={<>Ask about your money,<br />get your numbers</>}
          text="Ask things like &quot;can I afford concert tickets?&quot; The coach looks up your real totals before it answers. It's optional, and nothing goes to an AI provider until you turn it on."
          points={["Totals are calculated by BurnRate, not guessed by the AI", "Works out what's safe for the week ahead", "Off until you say yes, and you can turn it off any time"]}>
          <div className="lpanel">
            <div className="lpanel-card stack">
              <div className="bubble me">Can I do $60 on concert tickets this week?</div>
              <div className="bubble bot">Yes. You have $1,126 safe to spend until Friday, with rent already set aside. After $60 you'd still have about $95 a day.</div>
            </div>
          </div>
        </Feature>

        <section className="land-trust">
          <I.ShieldCheck size={28} />
          <div>
            <h2>Your bank login never touches BurnRate</h2>
            <p className="muted">You sign in to your bank through Plaid. BurnRate gets read-only access, keeps it encrypted on the server, and asks Plaid to revoke it when you disconnect. <Link to="/privacy">How your data is handled</Link></p>
          </div>
        </section>

        <section className="land-final">
          <h2 className="land-h2">Stop guessing what's left.</h2>
          <div className="land-ctas">
            <button className="btn btn-dark btn-lg" onClick={() => setAuth("up")}>Create your account <I.ChevronRight size={18} /></button>
            <button className="btn btn-text" onClick={demo}>Try it with sample data</button>
          </div>
        </section>
      </main>

      <footer className="land-foot">
        <div className="land-foot-in">
          <div className="stack" style={{ gap: 4 }}><Logo to="/signin" /><span className="small">Made for students juggling rent, roommates and a part-time paycheck.</span></div>
          <button className="btn btn-primary" onClick={() => setAuth("up")}>Get started <I.ChevronRight size={16} /></button>
        </div>
        <div className="land-foot-in small">
          <span>© {new Date().getFullYear()} BurnRate</span>
          <span className="row" style={{ gap: 18 }}><Link to="/privacy">Privacy</Link>{config.termsUrl && <a href={config.termsUrl}>Terms</a>}{config.supportEmail && <a href={`mailto:${config.supportEmail}`}>Support</a>}</span>
        </div>
      </footer>

      {auth && (
        <Sheet title={auth === "in" ? "Welcome back" : "Create your account"} onClose={close}>
          <AuthForm tab={auth} setTab={setAuth} />
        </Sheet>
      )}
    </div>
  );
}

function MiniRow({ name, sub, amt, pos }: { name: string; sub: string; amt: string; pos?: boolean }) {
  return <div className="lmini"><div><b>{name}</b><span>{sub}</span></div><b className={pos ? "pos" : ""}>{amt}</b></div>;
}
function Stat({ n, top, sub }: { n: string; top: string; sub: string }) {
  return <div className="lstat"><span className="tiny muted">{top}</span><b>{n}</b><span className="small muted">{sub}</span></div>;
}
function Feature({ eyebrow, title, text, points, children, flip }: { eyebrow: string; title: React.ReactNode; text: string; points: string[]; children: React.ReactNode; flip?: boolean }) {
  return (
    <section className={"land-feature" + (flip ? " flip" : "")}>
      <div className="stack">
        <div className="land-eyebrow">{eyebrow}</div>
        <h2 className="land-h2">{title}</h2>
        <p className="muted">{text}</p>
        <ul className="land-points">{points.map((p) => <li key={p}>{p}</li>)}</ul>
      </div>
      <div aria-hidden>{children}</div>
    </section>
  );
}

function AuthForm({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const { signedIn, startDemo } = useApp();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState(lastEmail());
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState(params.get("confirm") === "ok" ? "Email confirmed. Sign in to get started." : "");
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
  // Switching tabs clears old messages, except the switch right after creating an account.
  const keepMsg = useRef(false);
  useEffect(() => {
    if (keepMsg.current) { keepMsg.current = false; return; }
    setErr(""); setMsg((m) => (m.startsWith("Email confirmed") ? m : "")); setDevLink(undefined);
  }, [tab]);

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
        keepMsg.current = true;
        setMsg(r.message); setDevLink(r.devLink); setTab("in"); setPw(""); setPw2("");
      }
    } catch (ex) {
      if (ex instanceof ApiError) { setErr(ex.message); setDevLink(ex.data.devLink as string | undefined); if (typeof ex.data.wait === "number") setWait(ex.data.wait); }
      else setErr("Couldn't reach BurnRate. Check your connection.");
    } finally { setBusy(false); }
  };

  return (
    <form className="stack" onSubmit={submit} noValidate>
      {!forgot ? (
        <div className="seg" role="tablist" aria-label="Sign in or create an account" style={{ alignSelf: "stretch", display: "flex" }}>
          <button type="button" role="tab" aria-selected={tab === "in"} className={tab === "in" ? "on" : ""} style={{ flex: 1 }} onClick={() => setTab("in")}>Sign in</button>
          <button type="button" role="tab" aria-selected={tab === "up"} className={tab === "up" ? "on" : ""} style={{ flex: 1 }} onClick={() => setTab("up")}>Create account</button>
        </div>
      ) : <h3>Reset your password</h3>}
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
      <div className="auth-foot small muted">
        <span>Just looking? <button type="button" className="linkish" onClick={() => { startDemo(); nav("/"); }}>Explore with sample data</button></span>
        <span className="row" style={{ gap: 6 }}><I.ShieldCheck size={16} /> Bank logins go through Plaid. <Link to="/privacy">Privacy</Link></span>
      </div>
    </form>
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
