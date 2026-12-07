import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useApp } from "../store";
import { api } from "../api";
import { Icons as I, Sheet } from "../ui";
import type { Model } from "../../shared/model";
import { CAT } from "../../shared/categories";
import type { Chat } from "../../shared/types";
import { fmtMoney, uid, rng, hashStr } from "../../shared/util";
import { FeatureTip } from "../components/Tour";
import { AiDisclosure, useAiConsent } from "../components/Disclosures";
import { ApiError } from "../api";
import { todayLocal } from "../../shared/util";

// ---------- suggestions ----------
function suggestionPool(m: Model): { data: string[]; general: string[] } {
  const data: string[] = [];
  const top = m.month.top.filter((t) => t.category !== "housing" && t.category !== "bills");
  if (top[0]) data.push(`Why is my ${CAT[top[0].category].name.toLowerCase()} spending so high this month?`);
  if (top[1]) data.push(`How can I spend less on ${CAT[top[1].category].name.toLowerCase()}?`);
  for (const s of m.subs.list.slice(0, 3)) data.push(`Is ${s.name} worth keeping?`);
  if (m.friends.total > 0) data.push(`How do I get the ${fmtMoney(m.friends.total, { cents: m.friends.total % 100 !== 0 })} friends owe me back?`);
  if (m.balances.debts > 0) data.push("What's the fastest way to pay off my credit card?");
  if (m.month.lastSamePoint.spend && m.month.totals.spend > m.month.lastSamePoint.spend) data.push("Why am I spending more than last month?");
  if (m.changes.length) data.push(`${m.changes[0].name} went up. What should I do?`);
  data.push("Am I on track for this month?");
  const general = ["Where can I cut back?", "Can I afford a $200 purchase this week?", "Make me a simple weekly spending plan", "How big should my emergency fund be?", "What should I do with extra money?", "How do I build credit as a student?", "How do I split rent fairly with roommates?", "What's a realistic grocery budget?"];
  return { data, general };
}
function pickSuggestions(m: Model, seed: number): string[] {
  const { data, general } = suggestionPool(m);
  const r = rng(seed);
  const shuffle = <T,>(a: T[]) => a.map((x) => [r(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const d = shuffle(data).slice(0, 2), g = shuffle(general).slice(0, 4 - d.length);
  return shuffle([...d, ...g]);
}

// ---------- simple built-in answers (sample data mode, or when the coach is offline) ----------
function builtInAnswer(q: string, m: Model): string {
  const s = q.toLowerCase();
  const sub = m.subs.list.find((x) => s.includes(x.name.toLowerCase()));
  if (sub) return `**${sub.name}** costs **${fmtMoney(sub.monthly)}/mo**, which is **${fmtMoney(sub.yearly)}/yr**.\n\n- If you used it fewer than ~4 times last month, pause or cancel it.\n- Check for a student plan; many services halve the price.\n- Your subscriptions total **${fmtMoney(m.subs.monthly)}/mo**. Cutting one or two adds up fast.`;
  if (/owe|back|friend|venmo/.test(s)) return `Friends owe you **${fmtMoney(m.friends.total)}**.\n\n${m.friends.people.filter((p) => p.owed > 0).map((p) => `- **${p.name.split(" ")[0]}**: ${fmtMoney(p.owed)}`).join("\n")}\n\nSend a short, friendly reminder from the Split page with the exact amount and what it was for. People pay faster when it's specific and easy.`;
  if (/afford|\$\s?\d+|purchase/.test(s)) return `You have **${fmtMoney(Math.max(0, m.safe.amount))}** safe to spend ${m.safe.payday ? "until payday" : "over the next 30 days"} after bills and your buffer.\n\n- If the purchase is under that, you can afford it without touching your buffer.\n- Try it on Plan → What if… to see the before and after.`;
  if (/credit|card|debt|pay off/.test(s)) return `You owe **${fmtMoney(m.balances.debts)}** across cards and loans.\n\n- Pay at least the statement balance each month to avoid interest on new purchases.\n- Put any extra money toward the card with the highest APR first.\n- Use the payoff simulator on your card's page to see how much interest a bigger payment saves.`;
  if (/plan|weekly|budget/.test(s)) return `Here's a simple weekly plan:\n\n- **${fmtMoney(m.safe.perWeek, { cents: false })}/week** is safe to spend until payday.\n- Your recent pace is **${fmtMoney(m.plan.dailyPace * 7, { cents: false })}/week**.\n- Split it: groceries first, then a fixed amount for eating out, and keep the rest as slack.`;
  if (/extra money|invest|save/.test(s)) return `A good order for extra money:\n\n1. A small emergency fund (~$500–$1,000)\n2. High-interest debt like credit cards\n3. Any employer retirement match\n4. A full emergency fund (3–6 months)\n5. Low-cost index investing\n\nThis is general guidance, not personal investment advice.`;
  const top = m.month.top[0];
  const now = m.month.totals.byCategory, then = m.month.lastSamePoint.byCategory;
  const moved = (Object.keys({ ...now, ...then }) as (keyof typeof now)[])
    .map((c) => ({ c, d: (now[c] ?? 0) - (then[c] ?? 0) })).filter((x) => x.d > 0).sort((a, b) => b.d - a.d)[0];
  return `This month you've spent **${fmtMoney(m.month.totals.spend)}**, vs **${fmtMoney(m.month.lastSamePoint.spend)}** by this point last month.${moved ? ` The biggest jump is **${CAT[moved.c].name}** (up **${fmtMoney(moved.d)}**).` : top ? ` Your biggest category is **${CAT[top.category].name} (${fmtMoney(top.amount)})**.` : ""}\n\n- Your everyday burn rate is **${fmtMoney(m.month.burnPerDay)}/day**.\n- Subscriptions cost **${fmtMoney(m.subs.monthly)}/mo**. Look for one to cancel.\n- You have **${fmtMoney(Math.max(0, m.safe.amount))}** safe to spend until payday.`;
}

// minimal markdown: **bold**, bullet and numbered lists, paragraphs
function Md({ text }: { text: string }) {
  const bold = (s: string): ReactNode[] => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <b key={i}>{p.slice(2, -2)}</b> : p));
  const blocks = text.trim().split(/\n{2,}/);
  return <>{blocks.map((b, i) => {
    const lines = b.split("\n");
    if (lines.every((l) => /^\s*([-*•]|\d+\.)\s+/.test(l))) {
      const ordered = /^\s*\d+\./.test(lines[0]);
      const items = lines.map((l, j) => <li key={j}>{bold(l.replace(/^\s*([-*•]|\d+\.)\s+/, ""))}</li>);
      return ordered ? <ol key={i} style={{ margin: "6px 0", paddingLeft: 20 }}>{items}</ol> : <ul key={i}>{items}</ul>;
    }
    return <p key={i}>{lines.map((l, j) => <span key={j}>{j > 0 && <br />}{bold(l.replace(/^#+\s*/, ""))}</span>)}</p>;
  })}</>;
}

export function Coach() {
  const { state, model: m, mode, config, dispatch } = useApp();
  // A new chat each time the site is opened (per browser session).
  const [chatId, setChatId] = useState<string | null>(() => sessionStorage.getItem("br_chat"));
  const chat = state.chats.find((c) => c.id === chatId);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [seed, setSeed] = useState(() => hashStr(chatId ?? String(Date.now())));
  const [history, setHistory] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const suggestions = useMemo(() => pickSuggestions(m, seed), [m, seed]);
  const offline = mode === "demo" || !config.coach;
  const consent = useAiConsent();
  const needsConsent = !offline && !consent.consented;

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [chat?.messages.length, busy]);

  const newChat = () => { sessionStorage.removeItem("br_chat"); setChatId(null); setSeed(Date.now()); setErr(""); };

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || busy || needsConsent) return;
    setInput(""); setErr("");
    let id = chatId;
    const userMsg = { role: "user" as const, content: q, at: new Date().toISOString() };
    if (!chat) {
      id = uid("c_");
      const c: Chat = { id, title: q.length > 60 ? q.slice(0, 57) + "…" : q, createdAt: new Date().toISOString(), messages: [userMsg] };
      dispatch({ type: "newChat", chat: c });
      sessionStorage.setItem("br_chat", id); setChatId(id);
    } else dispatch({ type: "appendChat", id: id!, message: userMsg });
    const msgs = [...(chat?.messages ?? []), userMsg].map((x) => ({ role: x.role, content: x.content }));
    setBusy(true);
    try {
      let reply: string;
      if (offline) { await new Promise((r) => setTimeout(r, 500)); reply = builtInAnswer(q, m); }
      else reply = (await api<{ text: string }>("/coach", { messages: msgs, today: todayLocal() })).text;
      dispatch({ type: "appendChat", id: id!, message: { role: "assistant", content: reply, at: new Date().toISOString() } });
    } catch (e) {
      if (e instanceof ApiError && e.data.needsConsent) consent.withdraw();
      setErr((e as Error).message);
    } finally { setBusy(false); }
  };

  return (
    <>
      <FeatureTip id="coach" />
      <div className="row between wrap">
        <h1>Coach</h1>
        <div className="row">
          <button className="btn btn-ghost btn-sm" onClick={() => setHistory(true)}><I.History size={16} /> History</button>
          <button className="btn btn-primary btn-sm" onClick={newChat}><I.SquarePen size={16} /> New chat</button>
        </div>
      </div>
      <div className="card stack" style={{ minHeight: 420 }}>
        {needsConsent ? <AiDisclosure onAgree={consent.agree} /> : !chat ? (
          <div className="stack">
            <div className="row"><span className="logo-flame" style={{ width: 44, height: 44, borderRadius: 14 }}><I.MessageCircleHeart size={22} /></span>
              <div><h2>Hey! Ask me about your money.</h2><p className="small muted">I look up your real numbers as I need them: category totals, budgets, subscriptions, safe to spend, and specific purchases when you ask about them.{offline ? " (Sample mode: simple built-in answers.)" : ""}</p></div></div>
            <div className="row between"><span className="label">Try asking</span><button className="btn btn-text btn-sm" onClick={() => setSeed(seed + 1)}><I.Shuffle size={14} /> Shuffle</button></div>
            <div className="suggest">{suggestions.map((s) => <button key={s} onClick={() => send(s)}>{s}</button>)}</div>
          </div>
        ) : (
          <div className="chat" aria-live="polite">
            {chat.messages.map((msg, i) => <div key={i} className={"bubble " + (msg.role === "user" ? "me" : "bot")}>{msg.role === "user" ? msg.content : <Md text={msg.content} />}</div>)}
            {busy && <div className="bubble bot"><span className="spinner" style={{ width: 18, height: 18, borderWidth: 3, display: "inline-block" }} /></div>}
            <div ref={endRef} />
          </div>
        )}
        {err && <div className="error" role="alert">{err}</div>}
        <form className="composer" style={{ marginTop: "auto" }} onSubmit={(e) => { e.preventDefault(); void send(input); }}>
          <textarea className="input" rows={1} placeholder="Ask anything about your spending…" aria-label="Message" value={input} maxLength={2000} disabled={needsConsent}
            onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }} />
          <button className="btn btn-primary" disabled={!input.trim() || busy} aria-label="Send"><I.SendHorizontal size={18} /></button>
        </form>
        <p className="tiny muted center"><I.Info size={12} /> General guidance, not financial advice. The coach sees only the figures it looks up for your question, never account numbers or bank logins.</p>
      </div>
      {history && (
        <Sheet title="Past chats" onClose={() => setHistory(false)}>
          {state.chats.length === 0 ? <p className="muted">No chats yet.</p> : (
            <div className="list">
              {state.chats.map((c) => (
                <div key={c.id} className="list-item">
                  <button className="grow" style={{ background: "none", border: 0, textAlign: "left", cursor: "pointer", padding: 0 }} onClick={() => { setChatId(c.id); sessionStorage.setItem("br_chat", c.id); setHistory(false); }}>
                    <div className="bold ellipsis">{c.title}</div><div className="small muted">{new Date(c.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })} · {c.messages.length} messages</div>
                  </button>
                  <button className="icon-btn" aria-label={`Delete chat ${c.title}`} onClick={() => { dispatch({ type: "deleteChat", id: c.id }); if (c.id === chatId) newChat(); }}><I.Trash2 size={16} /></button>
                </div>
              ))}
            </div>
          )}
        </Sheet>
      )}
    </>
  );
}
