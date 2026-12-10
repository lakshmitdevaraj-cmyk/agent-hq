// P4 part D: the runner jobs of the Gemini backup writer. `write_email` (payload: campaign_id, lead_id, framework, optional step):
// writes the lead's emails with the existing generateOne (same refusals: do not contact, flagged lead, one draft per step), through the
// backup writer. Each email is saved in its own transaction, so a pause or a crash keeps what was written and a restart does the rest.
// The Gemini daily limit pauses the job until the next Pacific midnight (the runner restarts it the next time any job starts).
// Prints nothing itself; only short codes are ever stored as the error.
import { generateOne } from "../../netlify/functions/lib/sql/emails.ts";
import { resumeAtFor } from "../../netlify/functions/lib/gemini-pause";
import { countUsage } from "../../netlify/functions/lib/usage.ts";
import { realGemini, type GeminiCall } from "../../netlify/functions/lib/writer/gemini";
import { loadRules } from "../../netlify/functions/lib/writer/rules";
import { writeEmail } from "../../netlify/functions/lib/writer/write";
import { stateFromAddress, STATE_TZ, proposeSlots, validTimeZone } from "../../netlify/functions/lib/replydraft";
import { writeReplyDraft } from "../../netlify/functions/lib/writer/reply";
import { saveWrittenSocial, socialRecordExists } from "../../netlify/functions/lib/sql/social.ts";
import { draftAllowed } from "../../netlify/functions/lib/sql/fitflags.ts";
import { leadRecord } from "../../netlify/functions/lib/sql/leads.ts";
import { channelsFor, partsFor, type SocialChannel, type SocialType } from "../../netlify/functions/lib/social";
import { writeSocialPart } from "../../netlify/functions/lib/writer/social";
import { resolveInputs } from "../../netlify/functions/lib/fourstep";
import { PauseJob, type Handler } from "../run.ts";
import { inTx } from "../tx.ts";
import { randomUUID } from "node:crypto";

/** The proof line and offers as saved in Settings > Writing (defaults when never saved). */
async function writingInputs(q: Parameters<Handler>[0]["q"]) {
  const [s] = await q`select data from outreach_settings where key = 'settings'`;
  return resolveInputs((s?.data ?? {}) as Parameters<typeof resolveInputs>[0], "");
}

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
    const gemini = o.gemini ?? realGemini(process.env, fetch, { onCall: () => { void countUsage(ctx.q, "gemini", { source: "runner" }); } });
    const rules = o.rules ?? loadRules();
    const inputs = await writingInputs(ctx.q);
    const deps = { aiAvailable: async () => true, writeDraft: (input: Parameters<typeof writeEmail>[0]) => writeEmail(input, { gemini, rules, inputs }) };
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

/** `write_reply` (payload: reply_id): the reply draft, stored on the reply as data.reply_draft ("Check this"). Never sent. */
export function writeReplyJob(o: WriterOpts = {}): Handler {
  return async (ctx) => {
    const id = ctx.payload.reply_id;
    if (typeof id !== "string" || !id) throw code("bad_payload");
    const [r] = await ctx.q`select * from replies where id = ${id}`;
    if (!r) throw code("reply_not_found");
    if (r.opt_out === true) throw code("opted_out");
    const text = String(r.body_text ?? "").trim();
    if (!text) throw code("reply_empty");
    const [s] = await ctx.q`select data from outreach_settings where key = 'settings'`;
    const settings = ((s?.data as Record<string, unknown> | undefined) ?? {});
    const bookingLink = String(settings.booking_link ?? "").trim(), tz = String(settings.time_zone ?? "").trim();
    if (!bookingLink || !tz || !validTimeZone(tz)) throw code("settings_missing");
    const [lead] = r.lead_id ? await ctx.q`select name, address, contact_name from leads where id = ${r.lead_id as string}` : [];
    const [first] = r.original_email_id
      ? await ctx.q`select body_text, sender_name from emails where id = ${r.original_email_id as string}`
      : r.lead_id ? await ctx.q`select body_text, sender_name from emails where lead_id = ${r.lead_id as string} and not is_duplicate order by step limit 1` : [];
    const [camp] = r.campaign_id ? await ctx.q`select default_sender_name from campaigns where id = ${r.campaign_id as string}` : [];
    const senderName = String(first?.sender_name || camp?.default_sender_name || "Lakshmi Devaraj").trim();
    const st = stateFromAddress(lead?.address);
    const prospectTz = st ? STATE_TZ[st] : tz;
    const slots = proposeSlots(new Date(), tz, prospectTz);
    await ctx.progress({ done: 0, total: 1, note: "writing_reply" });
    let out;
    try {
      out = await writeReplyDraft({ reply: { from: r.from_address as string | null, subject: r.subject as string | null, text }, lead: (lead ?? {}) as Record<string, unknown>, ourEmail1: (first?.body_text as string | undefined) ?? null, slots, bookingLink, senderName },
        { gemini: o.gemini ?? realGemini(process.env, fetch, { onCall: () => { void countUsage(ctx.q, "gemini", { source: "runner" }); } }), rules: o.rules ?? loadRules() });
    } catch (e) { writerFailure(e); }
    const draft = { text: out.text, slots, sender_time_zone: tz, prospect_time_zone: prospectTz, assumed_zone: !st, status: "check", written_by: "gemini", written_model: out.model, retried: out.retried, drafted_at: new Date().toISOString() };
    await ctx.q`update replies set data = data || ${ctx.q.json({ reply_draft: draft } as never)} where id = ${id}`;
    await ctx.progress({ done: 1, total: 1, note: "writing_reply" });
  };
}

/** `write_social` (payload: campaign_id, lead_id, channel, type first|follow_up_email|follow_up_channel|sequence): one record per lead and channel, saved whole. */
export function writeSocialJob(o: WriterOpts = {}): Handler {
  return async (ctx) => {
    const p = ctx.payload;
    const channel = p.channel as SocialChannel, type = (typeof p.type === "string" ? p.type : "first") as SocialType;
    if (typeof p.campaign_id !== "string" || typeof p.lead_id !== "string" || !["facebook", "instagram", "linkedin"].includes(channel) || !["first", "follow_up_email", "follow_up_channel", "sequence"].includes(type)) throw code("bad_payload");
    const [row] = await ctx.q`select * from leads where id = ${p.lead_id} and campaign_id = ${p.campaign_id} and merged_into is null`;
    if (!row) throw code("lead_not_found");
    if (row.do_not_contact === true || row.stop_state === "do_not_contact") throw code("do_not_contact");
    if (row.stop_state === "replied") throw code("replied");
    const lead = leadRecord(row) as Record<string, unknown>;
    if (!draftAllowed(lead).ok) throw code("fit_flagged");
    const links = await ctx.q`select kind, url from lead_social_links where lead_id = ${p.lead_id}`;
    const social = { ...((lead.social as Record<string, string> | undefined) ?? {}), ...Object.fromEntries(links.map((l) => [l.kind as string, l.url as string])) };
    const url = channelsFor({ social }).find((c) => c.channel === channel)?.url;
    if (!url) throw code("no_channel_link");
    if (await socialRecordExists(ctx.q, p.campaign_id, p.lead_id, channel)) { await ctx.progress({ done: 1, total: 1, note: "writing_social" }); return; }
    const specs = partsFor(channel, type);
    const inputs = await writingInputs(ctx.q);
    const gemini = o.gemini ?? realGemini(process.env, fetch, { onCall: () => { void countUsage(ctx.q, "gemini", { source: "runner" }); } }), rules = o.rules ?? loadRules();
    const written: Array<{ key: (typeof specs)[number]["key"]; text: string; blocked: boolean; reasons: string[] }> = [];
    let model = "", calls = 0;
    await ctx.progress({ done: 0, total: specs.length, note: "writing_social" });
    for (const spec of specs) {
      try {
        const r = await writeSocialPart({ channel, type, key: spec.key, lead, earlier: written.map((w) => w.text) }, { gemini, rules, inputs });
        model = r.model; calls += r.retried ? 2 : 1;
        const hard = r.hits.filter((h) => h.level === "hard");
        written.push({ key: spec.key, text: r.text, blocked: hard.length > 0, reasons: hard.map((h) => `${h.label}. ${h.because}`.slice(0, 240)) });
      } catch (e) { writerFailure(e); }
      await ctx.progress({ done: written.length, total: specs.length, note: "writing_social" });
    }
    await inTx(ctx.q, (tx) => saveWrittenSocial(tx, { campaign_id: p.campaign_id as string, lead_id: p.lead_id as string, channel, url, type, parts: written, model, calls }));
  };
}
