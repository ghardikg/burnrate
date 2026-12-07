// What a safe-to-spend estimate is based on, shown right beside it.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useApp } from "../store";
import { api } from "../api";
import { Icons as I } from "../ui";
import { estimateBasis, type Connection } from "../../shared/basis";
import { fmtDate, fmtMoney } from "../../shared/util";

/** Bank connection statuses (for sync problems). Empty with sample data or without Plaid. */
export function useConnections(): Connection[] {
  const { mode } = useApp();
  const [items, setItems] = useState<Connection[]>([]);
  useEffect(() => {
    if (mode !== "user") return;
    api<{ items: Connection[] }>("/plaid/status").then((r) => setItems(r.items)).catch(() => {});
  }, [mode]);
  return items;
}

export function useBasis() {
  const { state, model: m } = useApp();
  return estimateBasis(state, m, new Date(), useConnections());
}

export function EstimateBasis({ compact }: { compact?: boolean }) {
  const b = useBasis();
  if (!b.hasBalance) return null;
  const when = b.lastSync ? new Date(b.lastSync).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : null;
  return (
    <div className="basis small" aria-label="What this estimate is based on">
      <div className="muted">
        Through <b>{fmtDate(b.horizonEnd, { weekday: "short", month: "short", day: "numeric" })}</b> ({b.horizonReason === "payday" ? "next paycheck" : "30 days"})
        {" · "}{b.bills.length ? <>{b.bills.length} bill{b.bills.length > 1 ? "s" : ""} included ({fmtMoney(b.billsTotal, { cents: false })})</> : "no bills due before then"}
        {" · "}{fmtMoney(b.buffer, { cents: false })} buffer kept aside
        {when && <> · balances synced {when}</>}
      </div>
      {b.issues.length > 0 && (
        <ul className="basis-issues" role="status">
          {(compact ? b.issues.slice(0, 2) : b.issues).map((x) => <li key={x}><I.TriangleAlert size={14} aria-hidden /> {x}</li>)}
          {compact && b.issues.length > 2 && <li><Link to="/plan">{b.issues.length - 2} more</Link></li>}
        </ul>
      )}
    </div>
  );
}

/** Shown instead of a number when there's no balance to start from. */
export function NoEstimate() {
  return (
    <div className="stack" style={{ gap: 6 }}>
      <div className="big muted" aria-label="No estimate">—</div>
      <p className="small muted">No checking, savings or cash account counts toward Safe to spend yet, so there's nothing to estimate from. Add one or turn on "Spendable" for an account in <Link to="/settings">Settings</Link>.</p>
    </div>
  );
}
