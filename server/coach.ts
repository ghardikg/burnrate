// AI money coach. It only receives a summary of totals built in the browser from the same
// numbers every page shows — never raw transactions or account numbers.

import { Router } from "express";
import { db, one } from "./db";
import { ai, aiConfigured, AiError } from "./ai";
import { requireUser } from "./auth";

const PER_MINUTE = 6, PER_DAY = 60;

const SYSTEM = `You are BurnRate's money coach for a college student. You see a summary of their real numbers (totals only).

Style: direct, warm and practical. Lead with the single most useful insight, then give 2–4 specific actions with real numbers from their data (e.g. "Cancel Adobe: **$22.99/mo, $276/yr**"). Keep answers short (under ~150 words unless they ask for a plan). Put key numbers in **bold**. Use short bullet lists for actions. Never invent numbers that aren't in the summary; if something isn't in the data, say so.

For extra money, suggest this order: a small emergency fund (~$500–$1,000), then high-interest debt like credit cards, then any employer retirement match, then a full emergency fund (3–6 months of expenses), then low-cost broad index investing.

Give general guidance only. Never recommend specific stocks, crypto, or other individual securities, and don't present yourself as a licensed advisor. If asked to recommend a specific investment, explain you can only give general guidance.`;

export const coachConfigured = aiConfigured;

/** Counts one AI call against the person's limits; returns an error message if they're over. */
export async function useAiQuota(uid: string, perMinute = PER_MINUTE, perDay = PER_DAY): Promise<string | null> {
  const now = Date.now();
  const minute = Number((await one<{ n: number }>("select count(*)::int as n from burnrate.ai_usage where user_id = $1 and ts > $2", [uid, now - 60000]))?.n ?? 0);
  const day = Number((await one<{ n: number }>("select count(*)::int as n from burnrate.ai_usage where user_id = $1 and ts > $2", [uid, now - 86400000]))?.n ?? 0);
  if (minute >= perMinute) return "You're going quickly. Give it a minute and try again.";
  if (day >= perDay) return `You've reached today's limit of ${perDay} AI requests. It resets within 24 hours.`;
  await db.q("insert into burnrate.ai_usage (user_id, ts) values ($1, $2)", [uid, now]);
  await db.q("delete from burnrate.ai_usage where ts < $1", [now - 2 * 86400000]);
  return null;
}

export const coachRouter = Router();

coachRouter.post("/", requireUser, async (req, res) => {
  const summary = String(req.body.summary ?? "").slice(0, 12000);
  const history = (Array.isArray(req.body.messages) ? req.body.messages : []).slice(-12)
    .filter((m: { role?: string; content?: unknown }) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m: { role: "user" | "assistant"; content: string }) => ({ role: m.role, content: m.content.slice(0, 4000) }));
  while (history.length && history[0].role !== "user") history.shift();
  if (!history.length || history[history.length - 1].role !== "user") return res.status(400).json({ error: "Ask a question first." });
  const over = await useAiQuota(req.user!.id);
  if (over) return res.status(429).json({ error: over });
  try {
    const text = await ai({ messages: [{ role: "system", content: SYSTEM + `\n\nTheir numbers right now:\n${summary}` }, ...history], maxTokens: 1500 });
    res.json({ text: text.trim() || "Sorry, I didn't catch that. Could you ask another way?" });
  } catch (e) {
    if (e instanceof AiError && e.message === "refused") return res.json({ text: "I can't help with that one, but I'm happy to talk through your budget, spending or debt." });
    if (e instanceof AiError) return res.status(e.status).json({ error: /set up/.test(e.message) ? "The coach isn't connected yet. Add a free GEMINI_API_KEY on the server." : e.message });
    res.status(503).json({ error: "The coach isn't available right now." });
  }
});

// ---------- receipt reading (category split) ----------
const CATS = ["groceries", "dining", "transport", "shopping", "entertainment", "bills", "housing", "health", "travel", "subscriptions", "personal", "education", "gifts", "fees", "other"];
export const receiptRouter = Router();
receiptRouter.post("/", requireUser, async (req, res) => {
  const image = String(req.body.image ?? ""), mediaType = String(req.body.mediaType ?? "image/jpeg");
  if (!image || image.length > 11_000_000 || !/^image\/(jpeg|png|webp)$/.test(mediaType)) return res.status(400).json({ error: "Send a JPEG, PNG or WebP photo under 8 MB." });
  const over = await useAiQuota(req.user!.id);
  if (over) return res.status(429).json({ error: over });
  try {
    const text = await ai({
      maxTokens: 3000,
      schema: { name: "receipt_parts", schema: { type: "object", additionalProperties: false, required: ["parts"], properties: { parts: { type: "array", items: { type: "object", additionalProperties: false, required: ["label", "category", "amount_cents"], properties: { label: { type: "string" }, category: { type: "string", enum: CATS }, amount_cents: { type: "integer" } } } } } } },
      messages: [{ role: "user", content: [
        { type: "image", dataUrl: `data:${mediaType};base64,${image}` },
        { type: "text", text: `Read this receipt. Group its items into spending categories (${CATS.join(", ")}). Food to cook at home is groceries; cleaning and household supplies are shopping; toiletries are personal. Return one part per category with a short label listing the main items and the total in cents for that category, spreading tax proportionally. The card charge was ${Number(req.body.total) || 0} cents.` },
      ] }],
    });
    const parsed = JSON.parse(text) as { parts: { label: string; category: string; amount_cents: number }[] };
    res.json({ parts: parsed.parts.filter((p) => CATS.includes(p.category) && p.amount_cents > 0).map((p) => ({ label: p.label.slice(0, 80), category: p.category, amount: p.amount_cents })) });
  } catch (e) {
    if (e instanceof SyntaxError) return res.status(502).json({ error: "Couldn't read that receipt. Try a clearer photo." });
    if (e instanceof AiError && /set up/.test(e.message)) return res.status(503).json({ error: "Receipt reading needs an AI key on the server (a free GEMINI_API_KEY works)." });
    if (e instanceof AiError && e.status === 429) return res.status(429).json({ error: e.message });
    res.status(503).json({ error: "Couldn't read that receipt right now." });
  }
});
