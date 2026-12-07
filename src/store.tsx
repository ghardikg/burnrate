import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AppState } from "../shared/types";
import { emptyState } from "../shared/types";
import { reduce, type Action } from "../shared/reducer";
import { computeModel, type Model } from "../shared/model";
import { buildDemoState } from "../shared/demo";
import { todayLocal } from "../shared/util";
import { api, ApiError } from "./api";

type Mode = "loading" | "signedOut" | "demo" | "user";
export interface Config { plaid: boolean; coach: boolean; ai?: boolean; aiName?: string | null; supabase?: boolean; plaidEnv?: string; supportEmail?: string | null; operatorName?: string | null; termsUrl?: string | null }

interface Ctx {
  mode: Mode;
  email?: string;
  locked: boolean;
  passkeys: number;
  config: Config;
  state: AppState;
  model: Model;
  today: string;
  dispatch: (a: Action | Action[]) => void;
  reload: () => Promise<void>;
  refreshMe: () => Promise<void>;
  startDemo: () => void;
  exitDemo: () => void;
  signedIn: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  lockNow: () => void;
  unlocked: () => Promise<void>;
  saving: boolean;
  saveError: string | null;
  toast: (msg: string, undo?: () => void) => void;
}

const AppCtx = createContext<Ctx | null>(null);
export function useApp(): Ctx { const c = useContext(AppCtx); if (!c) throw new Error("no app"); return c; }
export function useModel(): Model { return useApp().model; }

const LAST_EMAIL = "br_last_email";
export const lastEmail = () => localStorage.getItem(LAST_EMAIL) ?? "";

export function AppProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<Mode>("loading");
  const [email, setEmail] = useState<string>();
  const [locked, setLocked] = useState(false);
  const [passkeys, setPasskeys] = useState(0);
  const [config, setConfig] = useState<Config>({ plaid: false, coach: false });
  const [state, setState] = useState<AppState>(emptyState());
  const [today, setToday] = useState(todayLocal());
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ msg: string; undo?: () => void; id: number } | null>(null);
  const version = useRef(0);
  const queue = useRef<Action[][]>([]);
  const flushing = useRef(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const toast = useCallback((msg: string, undo?: () => void) => {
    const id = Date.now();
    setToastMsg({ msg, undo, id });
    setTimeout(() => setToastMsg((t) => (t?.id === id ? null : t)), undo ? 6000 : 3500);
  }, []);

  const loadServerState = useCallback(async () => {
    const r = await api<{ version: number; state: AppState }>("/state");
    version.current = r.version;
    setState(r.state);
  }, []);

  const refreshMe = useCallback(async () => {
    const me = await api<{ user: { email: string } | null; locked?: boolean; passkeys?: number }>("/auth/me");
    setPasskeys(me.passkeys ?? 0);
    if (me.user) { setEmail(me.user.email); setLocked(!!me.locked); }
    return void me;
  }, []);

  // boot
  useEffect(() => {
    (async () => {
      api<Config>("/config").then(setConfig).catch(() => {});
      if (sessionStorage.getItem("br_demo") === "1") { setState(buildDemoState(todayLocal())); setMode("demo"); return; }
      try {
        const me = await api<{ user: { email: string } | null; locked?: boolean; passkeys?: number }>("/auth/me");
        if (!me.user) return setMode("signedOut");
        setEmail(me.user.email); setPasskeys(me.passkeys ?? 0);
        if (me.locked) { setLocked(true); setMode("user"); return; }
        await loadServerState();
        setMode("user");
      } catch { setMode("signedOut"); }
    })();
  }, [loadServerState]);

  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    setSaving(true);
    try {
      while (queue.current.length) {
        const batch = queue.current[0];
        try {
          const r = await api<{ version: number }>("/actions", { actions: batch });
          queue.current.shift();
          const expected = version.current + 1;
          version.current = r.version;
          if (r.version !== expected && !queue.current.length) await loadServerState(); // someone else (a sync) changed data too
          setSaveError(null);
        } catch (e) {
          if (e instanceof ApiError && e.status === 423) { queue.current = []; setLocked(true); setState(emptyState()); break; }
          if (e instanceof ApiError && e.status === 401) { queue.current = []; setMode("signedOut"); break; }
          if (e instanceof ApiError && e.status === 400) { queue.current.shift(); setSaveError(e.message); await loadServerState(); continue; }
          setSaveError("Couldn't save. Retrying…");
          await new Promise((r) => setTimeout(r, 3000));
        }
      }
    } finally { flushing.current = false; setSaving(false); }
  }, [loadServerState]);

  const dispatch = useCallback((a: Action | Action[]) => {
    const list = Array.isArray(a) ? a : [a];
    setState((s) => list.reduce(reduce, s));
    if (modeRef.current === "user") { queue.current.push(list); void flush(); }
  }, [flush]);

  // keep in step with the server (bank syncs land there) and with the calendar
  useEffect(() => {
    const tick = async () => {
      setToday(todayLocal());
      if (modeRef.current !== "user" || locked || flushing.current || queue.current.length) return;
      try {
        const r = await api<{ version: number }>("/state/version");
        if (r.version !== version.current) await loadServerState();
      } catch (e) { if (e instanceof ApiError && e.status === 423) { setLocked(true); setState(emptyState()); } }
    };
    const iv = setInterval(tick, 60000);
    const onFocus = () => void tick();
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(iv); window.removeEventListener("focus", onFocus); };
  }, [locked, loadServerState]);

  const startDemo = useCallback(() => { sessionStorage.setItem("br_demo", "1"); setState(buildDemoState(todayLocal())); setLocked(false); setMode("demo"); }, []);
  const exitDemo = useCallback(() => { sessionStorage.removeItem("br_demo"); setState(emptyState()); setMode("signedOut"); }, []);
  const signedIn = useCallback(async (em: string) => {
    localStorage.setItem(LAST_EMAIL, em);
    sessionStorage.removeItem("br_demo");
    sessionStorage.removeItem("br_chat");
    setEmail(em); setLocked(false);
    await loadServerState(); await refreshMe();
    setMode("user");
  }, [loadServerState, refreshMe]);
  const signOut = useCallback(async () => {
    try { await api("/auth/signout", {}); } catch { /* ignore */ }
    sessionStorage.removeItem("br_chat");
    queue.current = []; version.current = 0;
    setState(emptyState()); setEmail(undefined); setLocked(false); setMode("signedOut");
  }, []);
  const lockNow = useCallback(() => {
    if (modeRef.current !== "user") return;
    setLocked(true);
    setState(emptyState()); // balances leave memory, not just the screen
    api("/auth/lock", {}).catch(() => {});
  }, []);
  const unlocked = useCallback(async () => { setLocked(false); await loadServerState(); }, [loadServerState]);

  const model = useMemo(() => computeModel(state, today), [state, today]);

  // theme
  useEffect(() => {
    // Signed out: use the last choice made on this device. Signed in: the account's choice.
    const signedIn = mode === "user" || mode === "demo";
    const pref = signedIn ? state.settings.theme : ((localStorage.getItem("br_theme") as typeof state.settings.theme | null) ?? "system");
    if (signedIn) localStorage.setItem("br_theme", pref);
    const apply = () => {
      const dark = pref === "dark" || (pref === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
      document.documentElement.dataset.theme = dark ? "dark" : "light";
    };
    apply();
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [state.settings.theme, mode]);

  const value: Ctx = { mode, email, locked, passkeys, config, state, model, today, dispatch, reload: loadServerState, refreshMe, startDemo, exitDemo, signedIn, signOut, lockNow, unlocked, saving, saveError, toast };
  return (
    <AppCtx.Provider value={value}>
      {children}
      {toastMsg && (
        <div className="toast" role="status">
          <span>{toastMsg.msg}</span>
          {toastMsg.undo && <button onClick={() => { toastMsg.undo!(); setToastMsg(null); }}>Undo</button>}
        </div>
      )}
    </AppCtx.Provider>
  );
}
