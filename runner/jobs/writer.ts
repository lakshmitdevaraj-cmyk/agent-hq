// P4 part D: the runner jobs of the Gemini backup writer. `write_email` (payload: campaign_id, lead_id, framework, optional step):
// writes the lead's emails with the existing generateOne (same refusals: do not contact, flagged lead, one draft per step), through the
// backup writer. Each email is saved in its own transaction, so a pause or a crash keeps what was written and a restart does the rest.
// The Gemini daily limit pauses the job until the next Pacific midnight (the runner restarts it the next time any job starts).
// Prints nothing itself; only short codes are ever stored as the error.
import { generateOne, planDraftPairs, emailRecord } from "../../netlify/functions/lib/sql/emails.ts";
import { writeJob } from "../../netlify/functions/lib/sql/campaigns.ts";
import { geminiFor, settingsData, type Q, type Settings, type WriterOpts } from "./aiclient.ts";
import { reviewDrafts, type ReviewStats } from "./review.ts";
import { planReview } from "../../netlify/functions/lib/sql/emails.ts";
import { resumeAtFor } from "../../netlify/functions/lib/gemini-pause";
import { loadRules } from "../../netlify/functions/lib/writer/rules";
import { writeEmail } from "../../netlify/functions/lib/writer/write";
import { stateFromAddress, STATE_TZ, proposeSlots, validTimeZone } from "../../netlify/functions/lib/replydraft";
import { writeReplyDraft } from "../../netlify/functions/lib/writer/reply";
import { saveWrittenSocial, socialRecordExists, socialStop } from "../../netlify/functions/lib/sql/social.ts";
import { draftAllowed } from "../../netlify/functions/lib/sql/fitflags.ts";
import { leadRecord } from "../../netlify/functions/lib/sql/leads.ts";
import { channelsFor, partsFor, type SocialChannel, type SocialType } from "../../netlify/functions/lib/social";
import { writeSocialPart } from "../../netlify/functions/lib/writer/social";
import { resolveInputs } from "../../netlify/functions/lib/fourstep";
import { PauseJob, Requeue, type Handler } from "../run.ts";
import { inTx } from "../tx.ts";
import { randomUUID } from "node:crypto";

/** The proof line and offers as saved in Settings > Writing (defaults when never saved). */
async function writingInputs(q: Parameters<Handler>[0]["q"]) {
  const [s] = await q`select data from outreach_settings where key = 'settings'`;
  return resolveInputs((s?.data ?? {}) as Parameters<typeof resolveInputs>[0], "");
}

export type { WriterOpts } from "./aiclient.ts";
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
    if (typeof p.campaign_id !== "string" || (p.lead_id !== undefined && typeof p.lead_id !== "string")) throw code("bad_payload");
    if (p.lead_id === undefined) return generateCampaign(ctx, o, p.campaign_id);
    const framework = typeof p.framework === "string" ? p.framework : "four-step";
    const steps = typeof p.step === "number" ? [p.step] : framework === "four-step" ? [1, 2, 3, 4] : [1];
    const gemini = geminiFor(o, ctx.q, "draft", await settingsData(ctx.q));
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
        { gemini: geminiFor(o, ctx.q, "draft", settings), rules: o.rules ?? loadRules() });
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
    // "Not now" pauses writing until its date (item 33a); any other reply stops it.
    if (row.stop_state === "replied") {
      if (socialStop(row, channel)?.code === "paused") throw code("paused");
      if ((row.data as Record<string, unknown> | null)?.reply_status !== "not_now") throw code("replied");
    }
    const lead = leadRecord(row) as Record<string, unknown>;
    if (!draftAllowed(lead).ok) throw code("fit_flagged");
    const links = await ctx.q`select kind, url from lead_social_links where lead_id = ${p.lead_id}`;
    const social = { ...((lead.social as Record<string, string> | undefined) ?? {}), ...Object.fromEntries(links.map((l) => [l.kind as string, l.url as string])) };
    const url = channelsFor({ social }).find((c) => c.channel === channel)?.url;
    if (!url) throw code("no_channel_link");
    if (await socialRecordExists(ctx.q, p.campaign_id, p.lead_id, channel)) { await ctx.progress({ done: 1, total: 1, note: "writing_social" }); return; }
    const specs = partsFor(channel, type);
    const inputs = await writingInputs(ctx.q);
    const gemini = geminiFor(o, ctx.q, "draft", await settingsData(ctx.q)), rules = o.rules ?? loadRules();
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

// ── Generate emails and Review drafts for a whole campaign (items 1 and 2) ──

const PLAIN: Record<string, string> = {
  gemini_key_refused: "Gemini refused the key. Check it in Settings.",
  gemini_model_unavailable: "Gemini does not know that model name. Check the models in Settings.",
  gemini_rate_limited: "Gemini is busy. Run it again in a few minutes.",
  gemini_unavailable: "Gemini is not answering. Run it again in a few minutes.",
};

/** Keeps the campaign page's banner (campaign_jobs) in step with how the job ended when it did not finish. */
async function banner(q: Q, campaignId: string, kind: "generate" | "review", resumeParams: Record<string, unknown>, work: () => Promise<void>): Promise<void> {
  try { await work(); }
  catch (e) {
    if (e instanceof Requeue) throw e; // the banner stays "running": the job carries on in a new run
    if (e instanceof PauseJob) await writeJob(q, campaignId, kind, { status: "paused", paused_reason: e.note, resume_at: e.until.toISOString(), resume_params: resumeParams, message: "Paused: Gemini daily limit reached." });
    else {
      const c = String((e as { code?: unknown })?.code ?? "failed");
      await writeJob(q, campaignId, kind, { status: "stopped", finished_at: new Date().toISOString(), message: PLAIN[c] ?? `It did not finish (${c}).` });
    }
    throw e;
  }
}

const newStats = () => ({ drafter_calls: 0, reviewer_calls: 0, helper_calls: 0, drafts_per_reviewer_call: [] as number[] });
/** A job taken again (after the daily limit, or after a runner stopped) skips what it already did since its first start. */
const since = (job: Record<string, unknown>) => (Number(job.attempts) > 1 && job.started_at ? new Date(new Date(job.started_at as string).getTime() - 60_000) : null);

/** Reviewing inside a job: a provider failure becomes a pause or a short code. */
async function reviewInJob(q: Q, campaignId: string, rows: Array<Record<string, unknown>>, o: WriterOpts, settings: Settings, stats: ReviewStats, onDone?: (n: number) => Promise<void>): Promise<void> {
  try { await reviewDrafts(q, campaignId, rows, { gemini: geminiFor(o, q, "review", settings), settings, stats }, onDone); }
  catch (e) { if (e instanceof Requeue) throw e; writerFailure(e); }
}

/** `write_email` without a lead: every lead of the campaign that lacks emails gets the four, then the AI reviews them. */
async function generateCampaign(ctx: Parameters<Handler>[0], o: WriterOpts, campaignId: string): Promise<void> {
  const q = ctx.q;
  const [camp] = await q`select default_sender_name, default_sender_company, default_sender_offer from campaigns where id = ${campaignId}`;
  if (!camp) throw code("campaign_not_found");
  await banner(q, campaignId, "generate", { campaign_id: campaignId }, async () => {
    const settings = await settingsData(q);
    const rules = o.rules ?? loadRules();
    const inputs = await writingInputs(q);
    const stats = newStats();
    const gemini = geminiFor(o, q, "draft", settings);
    const counted: typeof gemini = (req) => { stats.drafter_calls++; return gemini(req); };
    const deps = { aiAvailable: async () => true, writeDraft: (input: Parameters<typeof writeEmail>[0]) => writeEmail(input, { gemini: counted, rules, inputs }) };
    // Leads this job wrote for but could not review yet (it was paused or stopped), then leads that still lack an email.
    const from = since(ctx.job);
    const unreviewed = async () => (from ? await q`select * from emails where campaign_id = ${campaignId} and status = 'drafted' and not is_duplicate and framework = 'four-step' and written_by = 'gemini'
        and created_at >= ${from} and (reviewed_by is null or reviewed_by = 'code checks') order by lead_id, step` : []);
    const waiting = (await unreviewed()).map((e) => e.lead_id as string);
    const plan = await planDraftPairs(q, campaignId, "four-step");
    const toWrite = new Map(plan.pairs.map((p) => [p.lead.id, p.lead]));
    const leads = [...new Set([...waiting, ...toWrite.keys()])];
    const [prev] = await q`select status, total, made from campaign_jobs where campaign_id = ${campaignId} and kind = 'generate'`;
    const carried = prev && ["running", "paused"].includes(prev.status as string) ? prev : null;
    const total = Math.max(Number(carried?.total ?? 0), leads.length);
    let done = total - leads.length, made = Number(carried?.made ?? 0);
    const failures: Array<{ name: string; error: string }> = [];
    let providerErrors = 0;
    const report = async () => {
      await writeJob(q, campaignId, "generate", { status: "running", total, done, made, unit: "leads", emails_per_lead: 4, calls: stats, ...(failures.length ? { failures } : {}) });
      await ctx.progress({ done, total: Math.max(total, 1), note: "writing_emails" });
    };
    await report();
    for (const leadId of leads) {
      const lead = toWrite.get(leadId);
      for (const step of lead ? [1, 2, 3, 4] : []) {
        try {
          const rec = await inTx(q, (tx) => generateOne(tx, { campaign_id: campaignId, lead_id: leadId, framework: "four-step", step, total_steps: 4,
            sender_name: camp.default_sender_name ?? undefined, sender_company: camp.default_sender_company ?? undefined, sender_offer: camp.default_sender_offer ?? undefined }, deps, { newId: () => randomUUID().slice(0, 12) }));
          if (!(rec as { skipped?: unknown }).skipped) made++;
          providerErrors = 0;
        } catch (e) {
          const k = String((e as { code?: unknown })?.code ?? "");
          if (k === "daily_quota" || k === "auth" || k === "model_unavailable") writerFailure({ kind: k });
          // One lead's refusal or failed answer is reported and the others go on; a provider that keeps failing stops the job.
          if (["rate_limited", "unavailable", "timeout"].includes(k) && ++providerErrors >= 3) writerFailure({ kind: k });
          failures.push({ name: String(lead?.name ?? leadId), error: e instanceof Error ? e.message.slice(0, 160) : "did not finish" });
          break;
        }
      }
      // Whatever this job wrote for the lead and no AI has seen: reviewed now, so clean drafts become Ready.
      const rows = await q`select * from emails where campaign_id = ${campaignId} and lead_id = ${leadId} and status = 'drafted' and not is_duplicate and framework = 'four-step' and written_by = 'gemini' and (reviewed_by is null or reviewed_by = 'code checks') order by step`;
      if (rows.length) await reviewInJob(q, campaignId, rows.map(emailRecord), o, settings, stats);
      done++;
      await report();
      if (leadId !== leads[leads.length - 1]) ctx.checkTime();
    }
    await writeJob(q, campaignId, "generate", { status: "done", finished_at: new Date().toISOString(), message: failures.length ? `${failures.length} failed. Click Generate emails again to retry just those.` : null });
  });
}

/** `review_drafts` (payload: campaign_id, optional email_ids): every draft that is not Ready, or the ticked ones. */
export function reviewDraftsJob(o: WriterOpts = {}): Handler {
  return async (ctx) => {
    const id = ctx.payload.campaign_id;
    if (typeof id !== "string" || !id) throw code("bad_payload");
    const ids = Array.isArray(ctx.payload.email_ids) ? (ctx.payload.email_ids as unknown[]).filter((x): x is string => typeof x === "string") : undefined;
    const q = ctx.q;
    const [camp] = await q`select id from campaigns where id = ${id}`;
    if (!camp) throw code("campaign_not_found");
    await banner(q, id, "review", { campaign_id: id, ...(ids ? { email_ids: ids } : {}) }, async () => {
      const rows = await planReview(q, id, ids, { skipReviewedSince: since(ctx.job)?.toISOString() });
      const stats = newStats();
      const [prev] = await q`select status, total from campaign_jobs where campaign_id = ${id} and kind = 'review'`;
      const total = Math.max(prev && ["running", "paused"].includes(prev.status as string) ? Number(prev.total ?? 0) : 0, rows.length);
      const report = async (n: number) => {
        const done = total - rows.length + n;
        await writeJob(q, id, "review", { status: "running", total, done, calls: stats });
        await ctx.progress({ done, total: Math.max(total, 1), note: "reviewing" });
        if (n > 0 && n < rows.length) ctx.checkTime();
      };
      await report(0);
      await reviewInJob(q, id, rows, o, await settingsData(q), stats, report);
      await writeJob(q, id, "review", { status: "done", done: total, finished_at: new Date().toISOString(), message: null });
    });
  };
}
