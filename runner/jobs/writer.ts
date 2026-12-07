// P4 part D: the runner jobs of the Gemini backup writer. `write_email` (payload: campaign_id, lead_id, framework, optional step):
// writes the lead's emails with the existing generateOne (same refusals: do not contact, flagged lead, one draft per step), through the
// backup writer. Each email is saved in its own transaction, so a pause or a crash keeps what was written and a restart does the rest.
// The Gemini daily limit pauses the job until the next Pacific midnight (the runner restarts it the next time any job starts).
// Prints nothing itself; only short codes are ever stored as the error.
import { generateOne } from "../../netlify/functions/lib/sql/emails.ts";
import { resumeAtFor } from "../../netlify/functions/lib/gemini-pause";
import { realGemini, type GeminiCall } from "../../netlify/functions/lib/writer/gemini";
import { loadRules } from "../../netlify/functions/lib/writer/rules";
import { writeEmail } from "../../netlify/functions/lib/writer/write";
import { PauseJob, type Handler } from "../run.ts";
import { inTx } from "../tx.ts";
import { randomUUID } from "node:crypto";

export type WriterOpts = { gemini?: GeminiCall; rules?: string };
const code = (c: string) => Object.assign(new Error(c), { code: c });

/** Turns anything thrown while writing into a pause (daily limit) or a short code. */
export function writerFailure(e: unknown): never {
  const k = (e as { kind?: unknown })?.kind;
  if (k === "daily_quota" || (e as { code?: unknown })?.code === "daily_quota") throw new PauseJob(resumeAtFor(), "gemini_daily_limit");
  if (typeof k === "string") throw code(k === "auth" ? "gemini_key_refused" : `gemini_${k}`);
  const c = (e as { code?: unknown })?.code;
  throw code(typeof c === "string" && /^[a-z0-9_]{1,60}$/.test(c) ? c : "writer_failed");
}

export function writeEmailJob(o: WriterOpts = {}): Handler {
  return async (ctx) => {
    const p = ctx.payload;
    if (typeof p.campaign_id !== "string" || typeof p.lead_id !== "string") throw code("bad_payload");
    const framework = typeof p.framework === "string" ? p.framework : "four-step";
    const steps = typeof p.step === "number" ? [p.step] : framework === "four-step" ? [1, 2, 3, 4] : [1];
    const gemini = o.gemini ?? realGemini();
    const rules = o.rules ?? loadRules();
    const deps = { aiAvailable: async () => true, writeDraft: (input: Parameters<typeof writeEmail>[0]) => writeEmail(input, { gemini, rules }) };
    let done = 0;
    await ctx.progress({ done, total: steps.length, note: "writing_emails" });
    for (const step of steps) {
      try {
        await inTx(ctx.q, (tx) => generateOne(tx, { campaign_id: p.campaign_id, lead_id: p.lead_id, framework, step, total_steps: framework === "four-step" ? 4 : 1 }, deps, { newId: () => randomUUID().slice(0, 12) }));
      } catch (e) {
        const status = (e as { status?: unknown })?.status;
        // generateOne turns a writer error into an EmailError whose code is the kind (daily_quota, rate_limited, unavailable, timeout).
        if ((e as { code?: unknown })?.code === "daily_quota") writerFailure(e);
        if (typeof status === "number" && typeof (e as { code?: unknown }).code === "string") throw code((e as { code: string }).code);
        if (typeof status === "number") throw code(`refused_${status}`);
        writerFailure(e);
      }
      done++;
      await ctx.progress({ done, total: steps.length, note: "writing_emails" });
    }
  };
}
