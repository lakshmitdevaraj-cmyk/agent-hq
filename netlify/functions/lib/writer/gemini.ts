// P4 part D: a small Gemini client for the runners. The key is read from the environment (GEMINI_API_KEY: the runner's own secret),
// sent in a header (never in a URL), never stored and never put in an error. Errors carry a short kind and code, not Gemini's text.
export type GeminiKind = "daily_quota" | "rate_limited" | "unavailable" | "model_unavailable" | "auth" | "timeout" | "bad_answer" | "other";
export class GeminiError extends Error {
  kind: GeminiKind;
  code: string;
  retryAfterS?: number;
  constructor(kind: GeminiKind, retryAfterS?: number) {
    super(`gemini_${kind}`);
    this.kind = kind;
    this.code = `gemini_${kind}`;
    this.retryAfterS = retryAfterS;
  }
}
/** What a fake Gemini throws in tests to stand for the daily limit. */
export const quotaError = (): { kind: GeminiKind; code: string; message: string } => ({ kind: "daily_quota", code: "gemini_daily_quota", message: "gemini_daily_quota" });

export type GeminiCall = (req: { system: string; user: string; temperature?: number }) => Promise<{ json: unknown; model: string }>;
export const DEFAULT_MODEL = "gemini-2.5-flash";

function classify(status: number, text: string): GeminiError {
  if (status === 429) {
    if (/PerDay|per day|daily/i.test(text)) return new GeminiError("daily_quota");
    const m = text.match(/"retryDelay"\s*:\s*"([\d.]+)s"/) ?? text.match(/retry in ([\d.]+)s/i);
    return new GeminiError("rate_limited", m ? Math.ceil(Number(m[1])) : 15);
  }
  if (status >= 500) return new GeminiError("unavailable", 5);
  if (status === 404) return new GeminiError("model_unavailable");
  if (status === 401 || status === 403 || /API_KEY_INVALID|API key not valid/i.test(text)) return new GeminiError("auth");
  return new GeminiError("other");
}

function parseJson(text: string): unknown {
  const t = text.trim();
  try { return JSON.parse(t); } catch { /* fences or surrounding text */ }
  const s = t.replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/i, "").trim();
  try { return JSON.parse(s); } catch { /* first { to last } */ }
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch { /* fall through */ } }
  throw new GeminiError("bad_answer");
}

export function realGemini(env: Record<string, string | undefined> = process.env, doFetch: typeof fetch = fetch, opts: { sleep?: (ms: number) => Promise<void>; retries?: number; onCall?: () => void } = {}): GeminiCall {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const retries = opts.retries ?? 2;
  return async (req) => {
    const key = env.GEMINI_API_KEY;
    if (!key) throw new GeminiError("auth");
    const model = env.GEMINI_MODEL || DEFAULT_MODEL;
    const body = JSON.stringify({
      systemInstruction: { role: "system", parts: [{ text: req.system }] },
      contents: [{ role: "user", parts: [{ text: req.user }] }],
      generationConfig: { temperature: req.temperature ?? 0.4, responseMimeType: "application/json" },
    });
    for (let attempt = 0; ; attempt++) {
      let err: GeminiError;
      try {
        try { opts.onCall?.(); } catch { /* counting never fails a draft */ } // F4: every request counts against the day's quota, a retry too
        const r = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body, signal: AbortSignal.timeout(60_000),
        });
        if (r.ok) {
          const data = (await r.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
          const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
          if (!text) throw new GeminiError("bad_answer");
          return { json: parseJson(text), model };
        }
        err = classify(r.status, await r.text());
      } catch (e) {
        if (e instanceof GeminiError) err = e;
        else err = (e as { name?: string })?.name === "TimeoutError" || (e as { name?: string })?.name === "AbortError" ? new GeminiError("timeout") : new GeminiError("unavailable", 5);
      }
      const retryable = err.kind === "unavailable" || err.kind === "rate_limited" || err.kind === "timeout";
      if (!retryable || attempt >= retries) throw err;
      await sleep(Math.max((err.retryAfterS ?? 0) * 1000, 1000 * 2 ** attempt));
    }
  };
}
