// One AI layer for any provider with an OpenAI-compatible chat-completions API.
// Free options: Google Gemini (GEMINI_API_KEY, free tier from aistudio.google.com),
// Groq (GROQ_API_KEY), or Ollama running on this computer (AI_PROVIDER=ollama, no key, fully private).
// xAI still works with XAI_API_KEY. AI_MODEL / AI_VISION_MODEL / AI_BASE_URL override the presets.

interface Preset { name: string; baseUrl: string; model: string; vision?: string; keyEnv?: string; needsKey: boolean; maxOut?: number }
const PRESETS: Record<string, Preset> = {
  gemini: { name: "Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-3.5-flash-lite", keyEnv: "GEMINI_API_KEY", needsKey: true },
  groq: { name: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "openai/gpt-oss-120b", vision: "qwen/qwen3.8-27b", keyEnv: "GROQ_API_KEY", needsKey: true, maxOut: 6000 }, // free tier: ~8K tokens/minute
  ollama: { name: "Ollama", baseUrl: "http://localhost:11434/v1", model: "qwen3:8b", vision: "qwen3-vl:8b", needsKey: false },
  xai: { name: "Grok", baseUrl: "https://api.x.ai/v1", model: "grok-4.3", keyEnv: "XAI_API_KEY", needsKey: true },
  custom: { name: "AI", baseUrl: "", model: "", needsKey: false },
};

function pickProvider(): string | null {
  const p = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (p) return PRESETS[p] ? p : "custom";
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.GROQ_API_KEY) return "groq";
  if (process.env.XAI_API_KEY) return "xai";
  return null;
}

function settings() {
  const id = pickProvider();
  if (!id) return null;
  const p = PRESETS[id];
  const key = process.env.AI_API_KEY || (p.keyEnv ? process.env[p.keyEnv] : "") || "";
  const baseUrl = (process.env.AI_BASE_URL || p.baseUrl).replace(/\/+$/, "");
  const model = process.env.AI_MODEL || p.model;
  if (!baseUrl || !model || (p.needsKey && !key)) return null;
  const maxOut = Number(process.env.AI_MAX_OUTPUT_TOKENS) || p.maxOut;
  return { id, name: p.name, key, baseUrl, model, vision: process.env.AI_VISION_MODEL || p.vision || model, maxOut };
}

export const aiConfigured = () => !!settings();
export const aiName = () => settings()?.name ?? null;
export const aiModel = () => settings()?.model ?? null;

export class AiError extends Error {
  constructor(message: string, public status: number) { super(message); }
}

type Part = { type: "text"; text: string } | { type: "image"; dataUrl: string };
export interface ToolCall { id: string; name: string; arguments: string }
export type AiMessage =
  | { role: "system" | "user"; content: string | Part[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
export interface ToolDef { name: string; description: string; parameters: object }
interface Opts { messages: AiMessage[]; schema?: { name: string; schema: object }; tools?: ToolDef[]; maxTokens?: number; timeoutMs?: number }
export interface AiResult { text: string; toolCalls: ToolCall[]; tokens: number }

const toWire = (m: AiMessage): Record<string, unknown> => {
  if (m.role === "tool") return { role: "tool", tool_call_id: m.tool_call_id, content: m.content };
  if (m.role === "assistant") return { role: "assistant", content: m.content ?? "", ...(m.tool_calls?.length ? { tool_calls: m.tool_calls.map((t) => ({ id: t.id, type: "function", function: { name: t.name, arguments: t.arguments } })) } : {}) };
  return {
    role: m.role,
    content: typeof m.content === "string" ? m.content
      : m.content.map((c) => c.type === "text" ? { type: "text", text: c.text } : { type: "image_url", image_url: { url: c.dataUrl } }),
  };
};

/** Pulls the JSON object out of a reply that may be wrapped in prose or ``` fences. */
export function extractJson(text: string): string {
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : t;
  const a = body.indexOf("{"), b = body.lastIndexOf("}");
  return a >= 0 && b > a ? body.slice(a, b + 1) : body;
}

/** Rough size of a request in tokens (about 4 characters each), for budget reservations. */
export function estimateTokens(messages: AiMessage[], maxTokens: number): number {
  let chars = 0;
  for (const m of messages) {
    if (typeof m.content === "string") chars += m.content.length;
    else if (Array.isArray(m.content)) for (const c of m.content) chars += c.type === "text" ? c.text.length : 4000; // images: ~1k tokens
  }
  return Math.ceil(chars / 4) + maxTokens;
}

/**
 * One chat-completions call. Never call this directly from a route: go through `useAi` in
 * aibudget.ts, which enforces per-user limits and the global budget ceiling.
 */
export async function aiChat({ messages, schema, tools, maxTokens = 2000, timeoutMs = 120000 }: Opts): Promise<AiResult> {
  const s = settings();
  if (!s) throw new AiError("AI isn't set up on this server.", 503);
  const hasImage = messages.some((m) => (m.role === "user" || m.role === "system") && typeof m.content !== "string" && m.content.some((c) => c.type === "image"));
  const maxOut = s.maxOut ? Math.min(maxTokens, s.maxOut) : maxTokens;

  const send = async (format: "schema" | "object" | "none") => {
    let msgs = messages.map(toWire);
    if (schema && format !== "schema") {
      // No structured output: spell the shape out in the prompt instead.
      msgs = [{ role: "system", content: `Reply with only a JSON object (no prose, no code fences) matching this JSON Schema:\n${JSON.stringify(schema.schema)}` }, ...msgs];
    }
    const body: Record<string, unknown> = { model: hasImage ? s.vision : s.model, messages: msgs, max_tokens: maxOut };
    if (schema && format === "schema") body.response_format = { type: "json_schema", json_schema: { name: schema.name, schema: schema.schema, strict: true } };
    if (schema && format === "object") body.response_format = { type: "json_object" };
    if (tools?.length) { body.tools = tools.map((t) => ({ type: "function", function: t })); body.tool_choice = "auto"; }
    let r: Response;
    try {
      r = await fetch(`${s.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(s.key ? { Authorization: `Bearer ${s.key}` } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const msg = (e as Error).name === "TimeoutError" ? `${s.name} took too long to answer.`
        : s.id === "ollama" ? "Couldn't reach Ollama. Is it running (ollama serve)?" : `Couldn't reach ${s.name}.`;
      throw new AiError(msg, 503);
    }
    const raw = (await r.json().catch(() => ({}))) as unknown;
    const j = (Array.isArray(raw) ? raw[0] : raw) as {
      error?: { message?: string } | string;
      usage?: { total_tokens?: number; prompt_tokens?: number; completion_tokens?: number };
      choices?: { message?: { content?: string | null; refusal?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] }; finish_reason?: string }[];
    };
    return { r, j };
  };

  const formats: ("schema" | "object" | "none")[] = schema ? ["schema", "object", "none"] : ["none"];
  for (let i = 0; i < formats.length; i++) {
    const { r, j } = await send(formats[i]);
    const msg = typeof j.error === "string" ? j.error : j.error?.message ?? "";
    if (!r.ok) {
      if (r.status === 401 || r.status === 403 || (r.status === 400 && /api[ _-]?key/i.test(msg))) throw new AiError(`${s.name} rejected the API key.`, 503);
      if (r.status === 413 || (r.status === 400 && /too large|context length|tokens per minute/i.test(msg))) throw new AiError(`That was too big for ${s.name}'s free limit.`, 413);
      if (r.status === 429) throw new AiError(`${s.name}'s free limit is used up for now. Try again in a minute.`, 429);
      if (r.status === 404 && /model/i.test(msg)) throw new AiError(`${s.name} doesn't have the model "${hasImage ? s.vision : s.model}". Set AI_MODEL.`, 502);
      // Provider doesn't support this response_format: try the next, simpler one.
      if (r.status === 400 && i < formats.length - 1) continue;
      throw new AiError(`${s.name} error ${r.status}.`, 502);
    }
    const tokens = j.usage?.total_tokens ?? (j.usage?.prompt_tokens ?? 0) + (j.usage?.completion_tokens ?? 0);
    const c = j.choices?.[0]?.message;
    if (c?.refusal) throw new AiError("refused", 502);
    const toolCalls = (c?.tool_calls ?? []).map((t) => ({ id: t.id, name: t.function.name, arguments: t.function.arguments }));
    const text = (c?.content ?? "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    if (!text && !toolCalls.length) throw new AiError(`${s.name} returned an empty answer.`, 502);
    return { text: schema ? extractJson(text) : text, toolCalls, tokens: tokens || estimateTokens(messages, 0) };
  }
  throw new AiError(`${s.name} returned no answer.`, 502);
}
