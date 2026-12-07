import { useEffect, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useApp } from "./store";
import { Icons as I, Logo } from "./ui";
import { api } from "./api";
import { LockScreen } from "./pages/Lock";
import { WelcomeTour } from "./components/Tour";

const NAV = [
  { to: "/", label: "Home", icon: I.House, end: true },
  { to: "/activity", label: "Activity", icon: I.ListOrdered },
  { to: "/plan", label: "Plan", icon: I.CalendarRange },
  { to: "/split", label: "Split", icon: I.Users },
  { to: "/coach", label: "Coach", icon: I.MessageCircleHeart },
];

/** Locks after inactivity (or immediately when you leave the tab, if set to "immediately"). */
function useIdleLock() {
  const { mode, state, locked, lockNow } = useApp();
  const { enabled, delaySec } = state.settings.lock;
  useEffect(() => {
    if (mode !== "user" || locked || !enabled) return;
    let timer: number | undefined;
    const reset = () => { clearTimeout(timer); if (delaySec > 0) timer = window.setTimeout(lockNow, delaySec * 1000); };
    const onVis = () => { if (document.visibilityState === "hidden" && delaySec === 0) lockNow(); };
    const evs = ["pointerdown", "keydown", "scroll", "pointermove", "touchstart"];
    evs.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onVis);
    reset();
    return () => { clearTimeout(timer); evs.forEach((e) => window.removeEventListener(e, reset)); document.removeEventListener("visibilitychange", onVis); window.removeEventListener("blur", onVis); };
  }, [mode, locked, enabled, delaySec, lockNow]);
}

function ReconnectBanner() {
  const { mode, config } = useApp();
  const [items, setItems] = useState<{ id: string; institution: string; status: string }[]>([]);
  const nav = useNavigate();
  useEffect(() => {
    if (mode !== "user" || !config.plaid) return;
    const load = () => api<{ items: typeof items }>("/plaid/status").then((r) => setItems(r.items)).catch(() => {});
    load();
    const iv = setInterval(load, 120000);
    return () => clearInterval(iv);
  }, [mode, config.plaid]);
  const bad = items.filter((i) => i.status === "login_required");
  if (!bad.length) return null;
  return (
    <div className="banner terra" role="alert">
      <I.Link2Off size={20} />
      <span className="grow">{bad.map((b) => b.institution).join(", ")} needs you to log in again so BurnRate can keep syncing.</span>
      <button className="btn btn-primary btn-sm" onClick={() => nav("/settings?reconnect=" + bad[0].id)}>Reconnect</button>
    </div>
  );
}

/** Sun/moon button: flips between light and dark (Settings also offers "Auto"). */
export function ThemeToggle() {
  const { mode, dispatch } = useApp();
  const [, force] = useState(0);
  const dark = document.documentElement.dataset.theme === "dark";
  const flip = () => {
    const next = dark ? "light" : "dark";
    localStorage.setItem("br_theme", next);
    if (mode === "user" || mode === "demo") dispatch({ type: "updateSettings", patch: { theme: next } });
    else { document.documentElement.dataset.theme = next; force((n) => n + 1); }
  };
  return (
    <button className="avatar-btn" onClick={flip} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} title={dark ? "Light mode" : "Dark mode"}>
      {dark ? <I.Sun size={20} /> : <I.Moon size={20} />}
    </button>
  );
}

export function Layout() {
  const { mode, locked, exitDemo, saveError } = useApp();
  const nav = useNavigate();
  useIdleLock();
  if (locked) return <LockScreen />;
  return (
    <div className="app">
      <a href="#main" className="sr-only">Skip to content</a>
      <header className="header">
        <Logo />
        <nav className="nav" aria-label="Main">
          {NAV.map((n) => <NavLink key={n.to} to={n.to} end={n.end}><n.icon size={17} />{n.label}</NavLink>)}
        </nav>
        <div className="header-right">
          {mode === "demo" && <button className="demo-chip" onClick={() => { exitDemo(); nav("/signin"); }} title="Leave sample data">Sample data · Exit</button>}
          <ThemeToggle />
          <NavLink to="/settings" className="avatar-btn" aria-label="Settings and account"><I.UserRound size={20} /></NavLink>
        </div>
      </header>
      <main id="main" className="page">
        {saveError && <div className="banner" role="status"><I.CloudOff size={18} /> {saveError}</div>}
        <ReconnectBanner />
        <Outlet />
      </main>
      <WelcomeTour />
      <nav className="bottombar" aria-label="Main">
        {NAV.map((n) => <NavLink key={n.to} to={n.to} end={n.end}><n.icon size={20} />{n.label}</NavLink>)}
      </nav>
    </div>
  );
}
