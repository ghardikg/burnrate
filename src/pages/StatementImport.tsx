import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useApp } from "../store";
import { api } from "../api";
import { Icons as I, Sheet, CatIcon } from "../ui";
import { CATEGORIES, CAT } from "../../shared/categories";
import { statementToTxns, nextExpected, type StatementResult } from "../../shared/statement";
import { defaultSpendable, type Action } from "../../shared/reducer";
import { periodLabel } from "../../shared/recurring";
import type { Account, CategoryId } from "../../shared/types";
import { fmtMoney, fmtDate, uid, sum } from "../../shared/util";
import { FeatureTip } from "../components/Tour";

interface Read { fileName: string; result: StatementResult; target: string /* account id or "new" */ }

const TYPE_NAME: Record<string, string> = { checking: "Checking", savings: "Savings", credit: "Credit card", loan: "Loan", cash: "Cash", investment: "Investments" };
const fileToBase64 = (f: File) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(String(r.result).split(",")[1] ?? "");
  r.onerror = () => rej(new Error("Couldn't read that file."));
  r.readAsDataURL(f);
});

/** Upload PDF statements; BurnRate reads every transaction, then shows the bills and subscriptions it found. */
export function StatementImportSheet({ onClose }: { onClose: () => void }) {
  const { state, mode, config, dispatch, model: m, toast } = useApp();
  const useAi = !!config.ai && !!state.settings.aiConsentAt;
  const [reads, setReads] = useState<Read[]>([]);
  const [progress, setProgress] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [open, setOpen] = useState<number | null>(0);
  const [done, setDone] = useState<{ accountIds: string[]; added: number } | null>(null);

  const onFiles = async (files: FileList) => {
    const list = [...files].filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
    if (!list.length) return setErrors(["Choose PDF statements. For a CSV download, use Import CSV."]);
    setErrors([]);
    const out: Read[] = [], errs: string[] = [], base = reads.length;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      setProgress(`Reading ${f.name}${list.length > 1 ? ` (${i + 1} of ${list.length})` : ""}…`);
      try {
        if (f.size > 10 * 1024 * 1024) throw new Error("is over 10 MB");
        const result = await api<StatementResult>("/statement", { data: await fileToBase64(f) });
        const match = state.accounts.find((a) => result.last4 && a.mask === result.last4)
          ?? out.find((r) => r.target === "new" && r.result.last4 && r.result.last4 === result.last4 && r.result.accountType === result.accountType);
        out.push({ fileName: f.name, result, target: match ? ("id" in match ? match.id : "same:" + (base + out.indexOf(match))) : "new" });
      } catch (e) { errs.push(`${f.name}: ${(e as Error).message}`); }
    }
    setProgress(""); setErrors(errs);
    setReads((r) => [...r, ...out]);
  };

  const setCategory = (ri: number, li: number, c: CategoryId) => setReads((rs) => rs.map((r, i) => i !== ri ? r : { ...r, result: { ...r.result, lines: r.result.lines.map((l, j) => (j === li ? { ...l, category: c } : l)) } }));

  const existingExt = useMemo(() => new Set(state.txns.map((t) => t.accountId + "|" + t.externalId)), [state.txns]);

  const doImport = () => {
    const actions: Action[] = [];
    const newIds: Record<number, string> = {};
    const accountIds = new Set<string>();
    let added = 0;
    const now = new Date().toISOString();
    reads.forEach((r, i) => {
      let accountId: string;
      if (r.target === "new") {
        accountId = uid("a_");
        newIds[i] = accountId;
        const type = r.result.accountType ?? "checking";
        const debt = type === "credit" || type === "loan";
        const flow = sum(r.result.lines.map((l) => l.amount));
        // Opening balance so that the statement's transactions land on its closing balance.
        const closing = r.result.closingBalance ?? 0;
        const acc: Account = {
          id: accountId, name: r.result.accountName || [r.result.institution, TYPE_NAME[type]].filter(Boolean).join(" ") || "Account",
          type, mask: r.result.last4, institution: r.result.institution, balance: debt ? closing + flow : closing - flow, balanceMode: "computed",
          spendable: defaultSpendable(type), source: "manual",
        };
        actions.push({ type: "addAccount", account: acc });
      } else if (r.target.startsWith("same:")) accountId = newIds[Number(r.target.slice(5))];
      else accountId = r.target;
      accountIds.add(accountId);
      const txns = statementToTxns(r.result.lines, accountId);
      const fresh = txns.filter((t) => !existingExt.has(accountId + "|" + t.externalId)).length;
      added += fresh;
      // posted-oldest-first keeps the ledger tidy
      actions.push({ type: "ingest", txns: txns.sort((a, b) => a.date.localeCompare(b.date)), now });
      if (r.result.accountType === "credit" && (r.result.dueDate || r.result.minimumPayment)) {
        const acc = state.accounts.find((a) => a.id === accountId);
        if (!acc?.statement || !acc.statement.statementDate || (r.result.periodEnd ?? "") >= acc.statement.statementDate.value) {
          actions.push({ type: "updateAccount", id: accountId, patch: { statement: {
            ...(r.result.closingBalance !== undefined ? { statementBalance: { value: r.result.closingBalance, source: "bank" } } : {}),
            ...(r.result.periodEnd ? { statementDate: { value: r.result.periodEnd, source: "bank" } } : {}),
            ...(r.result.dueDate ? { dueDate: { value: r.result.dueDate, source: "bank" } } : {}),
            ...(r.result.minimumPayment ? { minimumPayment: { value: r.result.minimumPayment, source: "bank" } } : {}),
            ...(r.result.apr ? { apr: { value: r.result.apr, source: "bank" } } : {}),
          } } });
        }
      }
      actions.push({ type: "recordImport", record: { id: uid("imp_"), accountId, fileName: r.fileName, at: now, added: fresh, skipped: txns.length - fresh } });
    });
    dispatch(actions);
    setDone({ accountIds: [...accountIds], added });
  };

  if (done) {
    const found = m.series.filter((s) => s.status !== "dismissed" && !s.manual && s.accountId && done.accountIds.includes(s.accountId));
    const bills = found.filter((s) => s.kind === "bill"), income = found.filter((s) => s.kind === "income");
    return (
      <Sheet title="Imported" onClose={onClose} wide>
        <div className="stack">
          <div className="notice">Added {done.added} transactions. Statements you import again are skipped, so nothing doubles up.</div>
          <h3>Regular payments found</h3>
          {!found.length ? <p className="small muted">None yet. BurnRate spots a bill once it shows up on a schedule; importing two or three months of statements helps.</p> : (
            <div className="list">
              {[...bills, ...income].map((s) => (
                <div key={s.key} className="list-item" style={{ cursor: "default" }}>
                  <CatIcon id={s.category} size={36} />
                  <div className="grow">
                    <div className="bold ellipsis">{s.name}{s.isSubscription && <span className="badge" style={{ marginLeft: 6 }}>Subscription</span>}</div>
                    <div className="small muted">{s.kind === "income" ? "Income" : CAT[s.category].name} · {periodLabel(s.period)} · next about {fmtDate(s.nextDate < m.today ? nextExpected(s.nextDate, s.period, m.today) : s.nextDate)}</div>
                  </div>
                  <div className={"amt bold " + (s.kind === "income" ? "pos" : "")}>{s.kind === "income" ? "+" : ""}{fmtMoney(s.amount)}</div>
                </div>
              ))}
            </div>
          )}
          <p className="tiny muted">Amounts are estimates from what you've paid before. Confirm, edit or dismiss each one on the bills calendar.</p>
          <div className="row"><button className="btn btn-ghost" onClick={onClose}>Done</button><Link className="btn btn-primary grow" to="/plan?tab=calendar" onClick={onClose}>Open bills calendar</Link></div>
        </div>
      </Sheet>
    );
  }

  const usable = state.accounts.filter((a) => a.type !== "investment");
  return (
    <Sheet title="Import bank statements" onClose={onClose} wide>
      {mode === "user" && <FeatureTip id="statement" />}
      <div className="stack">
        {mode !== "user" ? <div className="warnbox"><I.Info size={18} /><span>Create an account (or sign in) to import your statements. Sample data can't be mixed with real data.</span></div> : <>
          <p className="small muted">
            Upload PDF statements from your bank or card. BurnRate pulls out every transaction{useAi ? ", works out what each purchase was and its category," : ""} and finds your bills, subscriptions and paychecks with their next dates and amounts.
            {config.ai && !useAi && <> AI labelling is off; <Link to="/settings#s-ai">turn on AI features</Link> to have each purchase labelled too.</>}
          </p>
          <label className="btn btn-ghost" style={{ alignSelf: "flex-start" }}>
            <I.Upload size={16} /> Choose PDF statements
            <input type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => { if (e.target.files?.length) void onFiles(e.target.files); e.target.value = ""; }} />
          </label>
          {progress && <div className="row small bold"><span className="spinner" style={{ width: 18, height: 18, borderWidth: 3 }} /> {progress}</div>}
          {errors.map((e) => <div key={e} className="error">{e}</div>)}

          {reads.map((r, ri) => {
            const flowIn = sum(r.result.lines.filter((l) => l.amount > 0).map((l) => l.amount)), flowOut = -sum(r.result.lines.filter((l) => l.amount < 0).map((l) => l.amount));
            const repeating = r.result.lines.filter((l) => l.repeats && l.repeats !== "none");
            return (
              <div key={ri} className="inset stack" style={{ gap: 10 }}>
                <div className="row between wrap">
                  <div>
                    <div className="bold">{r.result.accountName || r.result.institution || r.fileName}{r.result.last4 ? ` ··${r.result.last4}` : ""}</div>
                    <div className="small muted">{r.result.periodStart && r.result.periodEnd ? `${fmtDate(r.result.periodStart)} – ${fmtDate(r.result.periodEnd)} · ` : ""}{r.result.lines.length} transactions · in {fmtMoney(flowIn)} · out {fmtMoney(flowOut)}</div>
                  </div>
                  <span className="badge">{r.result.method === "ai" ? `Read by ${config.aiName ?? "AI"}` : "Read from text"}</span>
                </div>
                <label className="small bold">Into account{" "}
                  <select className="input" value={r.target} onChange={(e) => setReads((rs) => rs.map((x, i) => (i === ri ? { ...x, target: e.target.value } : x)))}>
                    <option value="new">New {TYPE_NAME[r.result.accountType ?? "checking"].toLowerCase()} account{r.result.last4 ? ` ··${r.result.last4}` : ""}</option>
                    {reads.slice(0, ri).map((p, pi) => p.target === "new" && <option key={"s" + pi} value={"same:" + pi}>Same as {p.fileName}</option>)}
                    {usable.map((a) => <option key={a.id} value={a.id}>{a.name}{a.mask ? ` ··${a.mask}` : ""}</option>)}
                  </select>
                </label>
                {repeating.length > 0 && <div className="small"><b>Looks regular:</b> {[...new Set(repeating.map((l) => `${l.merchant ?? l.description} (${l.repeats})`))].slice(0, 8).join(", ")}</div>}
                <button className="btn btn-text btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => setOpen(open === ri ? null : ri)}>{open === ri ? "Hide" : "Check"} transactions</button>
                {open === ri && (
                  <div style={{ maxHeight: 320, overflow: "auto" }}>
                    <table className="tbl"><tbody>
                      {r.result.lines.map((l, li) => (
                        <tr key={li}>
                          <td className="tiny muted" style={{ whiteSpace: "nowrap" }}>{fmtDate(l.date)}</td>
                          <td style={{ minWidth: 0 }}><div className="bold small ellipsis" style={{ maxWidth: 240 }}>{l.merchant ?? l.description}</div>{l.about && <div className="tiny muted">{l.about}</div>}</td>
                          <td>{r.result.method === "ai" && (
                            <select className="input" style={{ padding: "4px 8px", fontSize: 13 }} aria-label="Category" value={l.category ?? "other"} onChange={(e) => setCategory(ri, li, e.target.value as CategoryId)}>
                              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                            </select>)}</td>
                          <td className={"r " + (l.amount > 0 ? "pos" : "")} style={{ whiteSpace: "nowrap" }}>{fmtMoney(l.amount, { sign: l.amount > 0 })}</td>
                        </tr>
                      ))}
                    </tbody></table>
                  </div>
                )}
              </div>
            );
          })}
          {reads.length > 0 && <button className="btn btn-primary" onClick={doImport}>Import {sum(reads.map((r) => r.result.lines.length))} transactions</button>}
          <p className="tiny muted">Statements are read on the BurnRate server{useAi ? `; the text, with account and card numbers removed, is sent to ${config.aiName ?? "the AI provider"} to label each transaction` : ""}. The PDF itself isn't kept.</p>
        </>}
      </div>
    </Sheet>
  );
}
