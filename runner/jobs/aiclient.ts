// The Gemini client of a job: the model chosen in Settings (item 36; the current default when empty), the calls counted.
// Tests pass their own `gemini`, or a `fetch` and an `env` to see which model the real client asks for.
import { countUsage } from "../../netlify/functions/lib/usage.ts";
import { realGemini, type GeminiCall } from "../../netlify/functions/lib/writer/gemini";
import type { Handler } from "../run.ts";

export type WriterOpts = { gemini?: GeminiCall; rules?: string; fetch?: typeof fetch; env?: Record<string, string | undefined> };
export type Q = Parameters<Handler>[0]["q"];
export type Settings = Record<string, unknown>;

/** The Settings record ({} when never saved). */
export async function settingsData(q: Q): Promise<Settings> {
  const [s] = await q`select data from outreach_settings where key = 'settings'`;
  return (s?.data as Settings | undefined) ?? {};
}

export function geminiFor(o: WriterOpts, q: Q, role: "draft" | "review", settings: Settings): GeminiCall {
  if (o.gemini) return o.gemini;
  const env = o.env ?? process.env;
  const chosen = role === "review" ? settings.review_model : settings.draft_model || settings.gemini_model;
  const model = typeof chosen === "string" && chosen.trim() ? chosen.trim() : env.GEMINI_MODEL;
  return realGemini({ ...env, GEMINI_MODEL: model }, o.fetch ?? fetch, { onCall: () => { void countUsage(q, "gemini", { source: "runner" }); } });
}
