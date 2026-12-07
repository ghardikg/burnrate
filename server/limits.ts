// Rate limits enforced in the database, so they hold across restarts and every server instance.
import type { Request, Response, NextFunction } from "express";
import { db, pseudonym } from "./db";
import { securityEvent } from "./monitor";

/** Counts one hit. Returns seconds to wait if over `max` in the current window, else 0. */
export async function hit(bucket: string, subject: string, max: number, windowSec: number): Promise<number> {
  const now = Date.now(), winMs = windowSec * 1000, win = Math.floor(now / winMs);
  const key = `${bucket}:${pseudonym(subject)}`;
  const [row] = await db.q<{ count: number }>(
    "insert into burnrate.rate_limits (key, win, count, expires) values ($1, $2, 1, $3) on conflict (key, win) do update set count = burnrate.rate_limits.count + 1 returning count",
    [key, win, (win + 1) * winMs],
  );
  if (Math.random() < 0.02) await db.q("delete from burnrate.rate_limits where expires < $1", [now]);
  return row.count > max ? Math.ceil(((win + 1) * winMs - now) / 1000) : 0;
}

/** The client address as Express sees it (set TRUST_PROXY when behind a proxy, see README). */
export const clientIp = (req: Request) => req.ip ?? req.socket.remoteAddress ?? "unknown";

type By = "ip" | "user" | ((req: Request) => string | undefined);
export function limit(bucket: string, max: number, windowSec: number, by: By = "user", message = "Too many requests. Please wait a bit and try again.") {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const subject = by === "ip" ? clientIp(req) : by === "user" ? req.user?.id : by(req);
      if (!subject) return next();
      const wait = await hit(bucket, subject, max, windowSec);
      if (!wait) return next();
      res.setHeader("Retry-After", String(wait));
      void securityEvent("rate_limited", { userId: req.user?.id, detail: { route: bucket, limit: max } });
      res.status(429).json({ error: message, wait });
    } catch (e) { next(e); }
  };
}
