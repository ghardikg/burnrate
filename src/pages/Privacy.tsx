// How BurnRate handles data. Every statement here is checked against the code; when the code
// changes, update this page. Facts that only the operator knows (who runs this copy of BurnRate,
// a support address, terms) come from server settings and are left out when not set, rather than
// shown as placeholders.

import { Link } from "react-router-dom";
import { useApp } from "../store";
import { Logo } from "../ui";

export function Privacy() {
  const { config, mode } = useApp();
  const ai = config.aiName;
  const https = typeof location !== "undefined" && location.protocol === "https:";
  return (
    <div className="page" style={{ maxWidth: 760, margin: "0 auto" }}>
      <header className="row between" style={{ marginBottom: 24 }}>
        <Logo to={mode === "user" || mode === "demo" ? "/" : "/signin"} />
        <Link to={mode === "user" || mode === "demo" ? "/settings" : "/signin"} className="btn btn-ghost btn-sm">Back</Link>
      </header>
      <article className="card stack prose">
        <h1>How BurnRate handles your data</h1>
        <p className="small muted">Updated December 7, 2026.{config.operatorName ? ` This copy of BurnRate is run by ${config.operatorName}.` : ""}</p>

        <h2>What BurnRate stores</h2>
        <ul>
          <li>Your email address and, for sign-in, the account details kept by the sign-in service (below). BurnRate itself never stores your password when Supabase sign-in is in use.</li>
          <li>Your accounts, balances, transactions, categories, rules, budgets, splits and the friends' names you enter, chats with the coach, records of statement imports, and your settings, all in one record that only your account can open.</li>
          <li>For each connected bank: the Plaid access token (encrypted on the server), the bank's name and sync status. Never your bank username or password.</li>
          <li>Passkeys you add (public keys only) and your sign-in sessions.</li>
          <li>Counts of AI usage (time and size, not content) for usage limits, kept 40 days.</li>
          <li>Security events (for example "sign-in failed" or "sync failed") with a scrambled id instead of your name or email, kept 90 days.</li>
        </ul>
        <p>Statement PDFs and receipt photos are read and then discarded; the files aren't kept.</p>

        <h2>Who else handles it</h2>
        <ul>
          <li><b>Supabase</b> hosts BurnRate's database{config.supabase ? " and its sign-in service, which stores your email and password and sends confirmation and reset emails" : ""}.</li>
          {config.plaid && <li><b>Plaid</b> connects your bank when you choose to. You sign in to your bank inside Plaid's window; Plaid sends BurnRate account names, types, last 4 digits, balances, transactions and credit card statement details. See <a href="https://plaid.com/legal/#end-user-privacy-policy" target="_blank" rel="noreferrer">Plaid's End User Privacy Policy</a>.</li>}
          {ai && <li id="ai"><b>{ai}</b> runs the AI features, only if you turn them on. The coach sends your question, earlier messages in the chat, and only the figures it looks up to answer (such as a category total or up to 20 transactions with date, merchant, category and amount). Receipt reading sends the photo. Statement labelling sends the statement text with account, card and other long numbers removed. How long {ai} keeps this and whether it trains on it is set by {ai}'s terms.</li>}
        </ul>
        <p>BurnRate has no advertising, analytics, tracking pixels or session recording, and doesn't sell or share your data with anyone else.</p>

        <h2>How it's protected</h2>
        <ul>
          <li>Only BurnRate's server can read the database. Every request is checked against your signed-in session, and each person's data is kept apart by their account id.</li>
          <li>Bank access tokens are encrypted (AES-256-GCM) and never sent to your browser.</li>
          <li>Connections from BurnRate's server to {["Supabase", "Plaid", ...(ai ? [ai] : [])].join(", ").replace(/, ([^,]*)$/, " and $1")} are encrypted.{https ? " This site is served over HTTPS." : ""}</li>
          <li>Wrong passwords, password resets, AI requests and bank syncs are rate-limited.</li>
        </ul>

        <h2>Your choices</h2>
        <ul>
          <li><b>Download a copy:</b> Settings → My data → Back up.</li>
          <li><b>Turn AI off:</b> Settings → AI features. Nothing is sent to an AI provider while it's off.</li>
          <li><b>Disconnect a bank:</b> Settings → Accounts → Disconnect stops syncing, asks Plaid to revoke BurnRate's access, and removes that bank's accounts and transactions. If Plaid doesn't confirm the revocation right away, BurnRate keeps retrying and shows that it's still pending.</li>
          <li><b>Delete your account:</b> Settings → My data → Delete my account. After you re-enter your password, BurnRate revokes every bank connection, deletes your sign-in, and deletes everything listed above from its database. If a bank revocation can't be confirmed, only the encrypted access token is kept until Plaid confirms. Copies in the hosting provider's automatic database backups remain until those backups expire.</li>
        </ul>

        {(config.supportEmail || config.termsUrl) && <>
          <h2>Contact</h2>
          {config.supportEmail && <p>Questions or requests: <a href={`mailto:${config.supportEmail}`}>{config.supportEmail}</a></p>}
          {config.termsUrl && <p><a href={config.termsUrl} target="_blank" rel="noreferrer">Terms of use</a></p>}
        </>}
      </article>
    </div>
  );
}
