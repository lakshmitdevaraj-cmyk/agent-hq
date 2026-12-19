// P2 chunk 8: social messages and touches on Postgres (used when DATA_BACKEND=sql; the Blobs code in command.ts stays
// the default until P5). Same answers as the old cases, built with the same lib/ helpers. Intended differences are
// listed in scripts/db/test/social-equiv.test.mjs:
//   - One social record is its steps in `social_messages` (one row per step); a write locks them, rebuilds the old
//     record, applies the old rule and writes the steps back, in one transaction.
//   - No re-check or re-stamp on read (F44 is P4): a list returns the stored verdict. Verify still runs the free checks.
//   - F30: a do-not-contact lead's open steps are skipped by the database (migration 0015); verify answers Blocked and
//     mark_sent refuses. F11: Facebook page gone (fb_checked = gone) closes the Facebook channel the same way.
//   - F15: record_hand takes an optional `part`: that open step of a written run is marked sent with her own text.
//   - F34: touch.delete removes only hand-recorded touches (`source = 'manual'`).
//   - The AI writer stays on Blobs until P4: social.write, social.plan and the batch actions answer 501.
//   - F41: offerText gives the social reviewer the same offer text as the email reviewer (for the P4 writer).
import { factHits } from "../writer/evidence.ts";
import { CampaignError } from "./campaigns.ts";
import { refreshForLeads } from "./followups.ts";
import type { Q } from "./leads.ts";
import { checkSocialSeq } from "../socialseq.ts";
import { checkStep, type StepKind } from "../messagerules.ts";
import { socialOfferHits } from "../offers.ts";
import { precheckSocial, partsToList, type SocialChannel, type SocialPart, type SocialType } from "../social.ts";
import { deriveTouches, summarizeTouches, touchFromSent, parseSentOn, type Touch, type TouchChannel } from "../touches.ts";
import { resolveInputs, type StepInputs } from "../fourstep.ts";
import { dedupeReasons, mentionsRating } from "../messagerules.ts";
import { isTestReply, ownReplyEmailIds } from "../replies.ts";

type Row = Record<string, unknown>;
type Rec = Row & { id: string; campaign_id: string; lead_id: string; channel: SocialChannel; parts: SocialPart[]; type?: string; status?: string };

export type SocialAction = "outreach.social.list" | "outreach.social.create" | "outreach.social.update" | "outreach.social.mark_ready" | "outreach.social.verify" | "outreach.social.mark_sent"
  | "outreach.social.record_hand" | "outreach.social.delete" | "outreach.touch.delete" | "outreach.lead.touches" | "outreach.social.plan"
  | "outreach.social.write" | "outreach.social.batch.start" | "outreach.social.batch.status" | "outreach.social.batch.resume";
export const SOCIAL_ACTIONS: SocialAction[] = ["outreach.social.list", "outreach.social.create", "outreach.social.update", "outreach.social.mark_ready", "outreach.social.verify", "outreach.social.mark_sent",
  "outreach.social.record_hand", "outreach.social.delete", "outreach.touch.delete", "outreach.lead.touches", "outreach.social.plan",
  "outreach.social.write", "outreach.social.batch.start", "outreach.social.batch.status", "outreach.social.batch.resume"];
/** The actions that start or follow the AI writer in ai-background (Blobs until P4). */
export const AI_ACTIONS: SocialAction[] = ["outreach.social.write", "outreach.social.plan", "outreach.social.batch.start", "outreach.social.batch.status", "outreach.social.batch.resume"];
export const AI_501 = "Social messages are a runner job now: call outreach.runner.enqueue with kind write_social and {campaign_id, lead_id, channel, type}.";
export type SocialDeps = { newId: () => string; now?: () => Date; /** True when the connector writes, not Lakshmi. */ agent?: boolean };

/** The same text as lib/writer/review.ts DEFAULT_OFFER (a test checks they match). */
export const DEFAULT_OFFER = "We set up AI assistants that answer phone calls for home-service businesses, take the details and pass every enquiry to the owner.";

const CHANNELS = ["facebook", "instagram", "linkedin"];
const STEP: Record<string, Record<string, number>> = { facebook: { message: 1, follow_up: 2, last: 3 }, instagram: { message: 1, follow_up: 2, last: 3 }, linkedin: { note: 1, dm: 2, follow_up: 3, last: 4 } };
const RK = { ready: 0, check: 1, blocked: 2 } as const;
type RS = keyof typeof RK;
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : (v as string | null) ?? null);
const fail = (status: number, message: string, code?: string): never => { throw new CampaignError(status, message, code ? { code } : undefined); };
const str = (v: unknown) => (typeof v === "string" ? v : "");

// ── Records ────────────────────────────────────────────────────────────────

/** Fields kept in columns (record or step); everything else of the record lives in each step's `data`. */
const COLUMN_FIELDS = new Set(["id", "campaign_id", "lead_id", "channel", "url", "parts", "status", "type", "review_status", "review_reasons", "written_by", "created_at", "updated_at", "sent_at"]);

/** The rows of one record (one per step) put back into the old record. */
export function socialRecord(rows: Row[]): Rec {
  const steps = [...rows].sort((a, b) => Number(a.step) - Number(b.step));
  const first = steps[0];
  const seq = first.type === "sequence";
  const allSent = steps.every((x) => x.status === "sent");
  const parts: SocialPart[] = steps.map((x) => {
    const p: SocialPart = { key: x.step_key as SocialPart["key"], label: str(x.label), text: str(x.body) };
    if (x.sent_at) p.sent_at = iso(x.sent_at);
    if (x.skipped) p.skipped = true;
    if (seq && x.review_status) p.review_status = x.review_status as RS;
    if (seq && Array.isArray(x.review_reasons)) p.review_reasons = x.review_reasons as string[];
    if (x.touch_id) p.touch_id = x.touch_id as string;
    return p;
  });
  const open = parts.filter((p) => !p.sent_at && !p.skipped);
  const review = seq
    ? (["blocked", "check", "ready"] as RS[]).find((s) => steps.some((x) => x.review_status === s)) ?? null
    : ((first.review_status as RS | null) ?? null);
  const reasons = seq
    ? open.filter((x) => x.review_reasons?.length).flatMap((x) => x.review_reasons!.map((r) => `${x.key === "message" ? "first" : x.key}: ${r}`))
    : ((first.review_reasons as string[] | null) ?? []);
  const data = (first.data as Row) ?? {};
  const rec: Rec = {
    ...data,
    id: first.record_id as string, campaign_id: first.campaign_id as string, lead_id: first.lead_id as string, channel: first.channel as SocialChannel,
    url: first.url ?? "", parts, status: !seq && allSent ? "sent" : "drafted", type: (first.type as string) ?? undefined,
    review_status: review, review_reasons: (data.review_reasons_saved as string[] | undefined) ?? reasons,
    written_by: first.written_model ?? first.written_by ?? data.written_by ?? null,
    created_at: iso(first.created_at), updated_at: iso(first.updated_at),
  };
  delete (rec as Row).review_reasons_saved;
  if (!seq && allSent) rec.sent_at = parts.map((p) => p.sent_at).filter(Boolean).sort().at(-1) ?? null;
  if (rec.type === undefined) delete (rec as Row).type;
  return rec;
}

/** The steps of one lead's message on one channel (not duplicates), locked when `lock` is set. */
async function stepRows(q: Q, cid: string, lid: string, channel: string, lock = false): Promise<Row[]> {
  return lock
    ? q`select * from social_messages where campaign_id = ${cid} and lead_id = ${lid} and channel = ${channel} and not is_duplicate order by step for update`
    : q`select * from social_messages where campaign_id = ${cid} and lead_id = ${lid} and channel = ${channel} and not is_duplicate order by step`;
}

/** Writes a whole record back as its steps (replacing what was there), in the caller's transaction. */
async function saveRecord(q: Q, rec: Rec): Promise<void> {
  const writer = (m: unknown) => (/^gemini/i.test(str(m)) ? "gemini" : /^claude/i.test(str(m)) ? "claude" : str(m) === "lakshmi" || str(m) === "you" ? "lakshmi" : null);
  const extra: Row = Object.fromEntries(Object.entries(rec).filter(([k]) => !COLUMN_FIELDS.has(k)));
  if (rec.type !== "sequence") extra.review_reasons_saved = rec.review_reasons ?? [];
  await q`delete from social_messages where campaign_id = ${rec.campaign_id} and lead_id = ${rec.lead_id} and channel = ${rec.channel} and not is_duplicate`;
  const seq = rec.type === "sequence";
  for (const [i, p] of rec.parts.entries()) {
    const sent = !!p.sent_at || (!seq && rec.status === "sent");
    const row = {
      id: `${rec.id}:${p.key}`, record_id: rec.id, blob_key: `${rec.campaign_id}/${rec.lead_id}/${rec.channel}`, campaign_id: rec.campaign_id, lead_id: rec.lead_id,
      channel: rec.channel, step_key: p.key, step: STEP[rec.channel]?.[p.key] ?? i + 1, url: str(rec.url) || null, label: p.label ?? null, body: p.text ?? null,
      status: sent ? "sent" : p.skipped ? "skipped" : "drafted", type: rec.type ?? null,
      review_status: (seq ? p.review_status : (rec.review_status as RS | null)) ?? null,
      review_reasons: q.json((seq ? p.review_reasons : (rec.review_reasons as string[])) ?? null),
      written_by: writer(rec.written_by), written_model: str(rec.written_by) || null,
      sent_at: p.sent_at ?? (sent ? (rec.sent_at as string | null) ?? null : null), skipped: p.skipped === true, touch_id: p.touch_id ?? null, is_duplicate: false,
      created_at: (rec.created_at as string | null) ?? null, updated_at: (rec.updated_at as string | null) ?? null,
      data: q.json({ ...extra, ...((p as Row).sent_text_differs ? { sent_text_differs: true } : {}) }),
    };
    await q`insert into social_messages ${q(row)}`;
  }
}

async function readRecord(q: Q, cid: string, lid: string, channel: string, lock = false): Promise<Rec | null> {
  const rows = await stepRows(q, cid, lid, channel, lock);
  return rows.length ? socialRecord(rows) : null;
}

async function settings(q: Q): Promise<Row> {
  const [s] = await q`select data from outreach_settings where key = 'settings'`;
  return (s?.data as Row) ?? {};
}

// ── Stops (F30, F11) ───────────────────────────────────────────────────────

export type SocialStop = { code: "do_not_contact" | "page_gone" | "paused"; reason: string };
/** Why a lead's channel is closed for social messages, or null. A bounce stops email only (F7), never a social channel. */
export function socialStop(lead: Row | null | undefined, channel: string, today = new Date().toISOString().slice(0, 10)): SocialStop | null {
  if (!lead) return null;
  if (lead.stop_state === "do_not_contact" || lead.do_not_contact === true) return { code: "do_not_contact", reason: "Do not contact: this lead asked not to be contacted." };
  const fb = ((lead.data as Row | null)?.fb_checked as Row | null | undefined) ?? null;
  if (channel === "facebook" && fb?.result === "gone") return { code: "page_gone", reason: "Facebook page gone: this channel is closed for this lead." };
  // "Not now" (item 33a): no new message until the check-back date. What she sends by hand is still recorded.
  const d = (lead.data as Row | null) ?? {};
  if (lead.stop_state === "replied" && d.reply_status === "not_now" && typeof d.check_back_on === "string" && d.check_back_on > today) return { code: "paused", reason: `Paused until ${d.check_back_on}: they said not now.` };
  return null;
}

async function leadRow(q: Q, cid: string, lid: string): Promise<Row | null> {
  const [l] = await q`select id, campaign_id, name, stop_state, do_not_contact, merged_into, data from leads where id = ${lid} and campaign_id = ${cid}`;
  return l ?? null;
}

// ── Free checks (the twin of verifySocialRecord) ───────────────────────────

/** An email to this lead or a message on another channel already states the rating (as leadRatingUsed). */
async function ratingElsewhere(q: Q, cid: string, lid: string, channel: string): Promise<boolean> {
  const rows = await q`select body_text as t from emails where campaign_id = ${cid} and lead_id = ${lid}
                       union all select body as t from social_messages where campaign_id = ${cid} and lead_id = ${lid} and channel <> ${channel} and not is_duplicate`;
  return rows.some((r) => mentionsRating(str(r.t)));
}

const partsMap = (parts: SocialPart[]): Record<string, string> => Object.fromEntries(parts.map((p) => [p.key, p.text]));

/**
 * The writing rules' findings for a single message (not a written run): the same checks as a step of a run and as an email
 * (messagerules checkStep and the saved offers), whoever wrote it. The step comes from the part's key; an old follow-up record
 * keeps the key "message" and its type says it is a follow-up.
 */
function bodyFindings(channel: SocialChannel, texts: Record<string, string>, type: SocialType, inp: StepInputs, businessName?: string | null, ratingAlready = false, hardOnly = false): string[] {
  const out: string[] = [];
  for (const [key, text] of Object.entries(texts)) {
    if (!text.trim()) continue;
    const part = key === "note" ? "note" : key === "last" ? "last" : key === "follow_up" || type !== "first" ? "follow_up" : "first";
    const kind: StepKind = part === "note" ? "linkedin_note" : part === "first" ? "social_first" : part === "last" ? "social_last" : "social_follow_up";
    const hits = [...checkStep(kind, text, { channel, businessName, ratingAlready, proofLine: inp.proofLine, namedSources: inp.namedSources, freeAsset: part === "follow_up" ? inp.offers.social : undefined }), ...socialOfferHits(part, text, inp.offers)];
    for (const h of hits) if (!hardOnly || h.level === "hard") out.push(`Code check: ${h.label}${h.excerpt ? ` ("${h.excerpt}")` : ""}. ${h.because}`.slice(0, 240));
  }
  return out;
}
/** D5 (18 Dec): a connector draft that fails a hard check is refused with the reasons, and nothing is saved. */
function refuseHard(reasons: string[]): void {
  if (reasons.length) fail(400, `Not saved. ${[...new Set(reasons.map((r) => r.replace(/^Code check: /, "")))].join("; ")}`.slice(0, 500), "blocked_by_checks");
}
const worst = (parts: SocialPart[]): RS => parts.filter((x) => !x.sent_at && !x.skipped).reduce((w, x) => (x.review_status && RK[x.review_status] > RK[w] ? x.review_status : w), "ready" as RS);

async function freeChecks(q: Q, rec: Rec): Promise<Array<{ key: string; label: string; reasons: string[] }>> {
  if (rec.type !== "sequence" || rec.status === "sent") return [];
  const inp = resolveInputs((await settings(q)) as Parameters<typeof resolveInputs>[0], "");
  const checks = checkSocialSeq(rec.channel, partsMap(rec.parts), inp, { ratingElsewhere: await ratingElsewhere(q, rec.campaign_id, rec.lead_id, rec.channel) });
  const out: Array<{ key: string; label: string; reasons: string[] }> = [];
  for (const p of rec.parts) {
    if (p.sent_at || p.skipped) continue;
    const ck = checks.find((x) => x.key === p.key);
    if (ck && ck.hits.some((h) => h.level === "hard")) out.push({ key: p.key, label: p.label, reasons: ck.reasons });
  }
  return out;
}

/** Ready steps (or a Ready single message) that fail the current body checks become "Check this" with the reasons; saved. Returns the new record, or null when nothing changed. */
async function demoteReady(q: Q, rec: Rec): Promise<Rec | null> {
  if (rec.status === "sent") return null;
  const now = new Date().toISOString();
  if (rec.type === "sequence") {
    const inp = resolveInputs((await settings(q)) as Parameters<typeof resolveInputs>[0], "");
    const checks = checkSocialSeq(rec.channel, partsMap(rec.parts), inp, { ratingElsewhere: await ratingElsewhere(q, rec.campaign_id, rec.lead_id, rec.channel) });
    let changed = false;
    const parts = rec.parts.map((p0) => {
      if (p0.sent_at || p0.skipped || p0.review_status !== "ready") return p0;
      const ck = checks.find((x) => x.key === p0.key);
      if (!ck || ck.status === "ready") return p0;
      changed = true;
      return { ...p0, review_status: ck.status as RS, review_reasons: dedupeReasons(["Checked again before it could be used: not Ready.", ...ck.reasons]) };
    });
    if (!changed) return null;
    await saveRecord(q, { ...rec, parts, review_status: worst(parts), reviewed_by: "code checks", updated_at: now } as Rec);
    return socialRecord(await stepRows(q, rec.campaign_id, rec.lead_id, rec.channel));
  }
  if (rec.review_status !== "ready") return null;
  const type = (rec.type ?? "first") as SocialType;
  const found = [...precheckSocial(rec.channel as SocialChannel, partsMap(rec.parts), { type, factCount: (rec.draft_facts as unknown[] | undefined)?.length ?? 0, factUsed: rec.fact_used as number | null | undefined } as Parameters<typeof precheckSocial>[2]), ...bodyFindings(rec.channel, partsMap(rec.parts), type, resolveInputs((await settings(q)) as Parameters<typeof resolveInputs>[0], "")).map((x) => x.replace(/^Code check: /, ""))];
  if (!found.length) return null;
  await saveRecord(q, { ...rec, review_status: "check", review_reasons: dedupeReasons(["Checked again before it could be used: not Ready.", ...found.map((f) => `Code check: ${f}`)]), reviewed_by: "code checks", updated_at: now } as Rec);
  return socialRecord(await stepRows(q, rec.campaign_id, rec.lead_id, rec.channel));
}

/** Marks the steps the free checks block as Blocked and saves the record when that changes it (as verifySocialRecord). */
async function verifyAndSave(q: Q, rec: Rec): Promise<{ rec: Rec; blocked: Array<{ key: string; label: string; reasons: string[] }> }> {
  // UAT round 2: a draft that still shows Ready must pass every body check (soft ones too) before it is verified: if not, it becomes "Check this".
  const soft = await demoteReady(q, rec);
  if (soft) rec = soft;
  const blocked = await freeChecks(q, rec);
  const hit = new Map(blocked.map((b) => [b.key, b]));
  let changed = false;
  const parts = rec.parts.map((p) => {
    const b = hit.get(p.key);
    if (!b || p.review_status === "blocked") return p;
    changed = true;
    return { ...p, review_status: "blocked" as const, review_reasons: b.reasons };
  });
  if (!changed) return { rec, blocked };
  const next = { ...rec, parts, review_status: worst(parts) } as Rec;
  await saveRecord(q, next);
  return { rec: socialRecord(await stepRows(q, rec.campaign_id, rec.lead_id, rec.channel)), blocked };
}

/**
 * UAT 1: re-check every unsent social draft that shows Ready (old Facebook drafts came in Ready with a rating or "I noticed" in them).
 * Same free checks as a save (precheckSocial for a single message, checkSocialSeq for a sequence). A draft that fails is no longer Ready:
 * "check" (a sequence step that has a hard hit: "blocked"). Nothing is sent or deleted; `apply: false` only counts. Safe to run again.
 */
export async function recheckReadySocial(q: Q, opts: { apply: boolean; campaignId?: string }): Promise<{ looked: number; downgraded: number; blocked: number }> {
  const keys = await q`select distinct campaign_id, lead_id, channel from social_messages where review_status = 'ready' and status <> 'sent' and sent_at is null and not is_duplicate and (${opts.campaignId ?? null}::text is null or campaign_id = ${opts.campaignId ?? null})`;
  const inp = resolveInputs((await settings(q)) as Parameters<typeof resolveInputs>[0], "");
  let downgraded = 0, blockedN = 0;
  const now = new Date().toISOString();
  for (const k of keys) {
    const rec = await readRecord(q, k.campaign_id as string, k.lead_id as string, k.channel as string, opts.apply);
    if (!rec) continue;
    if (rec.type === "sequence") {
      const checks = checkSocialSeq(rec.channel, partsMap(rec.parts), inp, { ratingElsewhere: await ratingElsewhere(q, rec.campaign_id, rec.lead_id, rec.channel) });
      let changed = false, anyBlocked = false;
      const parts = rec.parts.map((p0) => {
        if (p0.sent_at || p0.skipped || p0.review_status !== "ready") return p0;
        const ck = checks.find((x) => x.key === p0.key);
        if (!ck || ck.status === "ready") return p0;
        changed = true; if (ck.status === "blocked") anyBlocked = true;
        return { ...p0, review_status: ck.status as RS, review_reasons: dedupeReasons(["Re-checked with the current rules: not Ready.", ...ck.reasons]) };
      });
      if (!changed) continue;
      downgraded++; if (anyBlocked) blockedN++;
      if (opts.apply) await saveRecord(q, { ...rec, parts, review_status: worst(parts), reviewed_by: "code checks", updated_at: now } as Rec);
    } else {
      const type = (rec.type ?? "first") as SocialType;
      const found = [...precheckSocial(rec.channel as SocialChannel, partsMap(rec.parts), { type, factCount: (rec.draft_facts as unknown[] | undefined)?.length ?? 0, factUsed: rec.fact_used as number | null | undefined } as Parameters<typeof precheckSocial>[2]), ...bodyFindings(rec.channel, partsMap(rec.parts), type, resolveInputs((await settings(q)) as Parameters<typeof resolveInputs>[0], "")).map((x) => x.replace(/^Code check: /, ""))];
      if (!found.length) continue;
      downgraded++;
      if (opts.apply) await saveRecord(q, { ...rec, review_status: "check", review_reasons: dedupeReasons(["Re-checked with the current rules: not Ready.", ...found.map((f) => `Code check: ${f}`)]), reviewed_by: "code checks", updated_at: now } as Rec);
    }
  }
  return { looked: keys.length, downgraded, blocked: blockedN };
}

// ── Touches ────────────────────────────────────────────────────────────────

const touchOf = (t: Row): Touch & { snapshot?: Rec } => ({ ...((t.data as Row) ?? {}), id: t.id as string, lead_id: t.lead_id as string, campaign_id: (t.campaign_id as string | null) ?? null, channel: t.channel as TouchChannel,
  kind: t.kind as Touch["kind"], sent_at: iso(t.sent_at)!, text: str(t.body), subject: (t.subject as string | null) ?? null, source: t.source as Touch["source"], ...(t.ref ? { ref: t.ref as string } : {}) });

async function storedTouches(q: Q, lid: string): Promise<Array<Touch & { snapshot?: Rec }>> {
  return (await q`select * from touches where lead_id = ${lid} order by sent_at, id`).map(touchOf);
}

async function writeTouch(q: Q, t: Touch & { snapshot?: Rec }): Promise<void> {
  const { id, lead_id, campaign_id, channel, kind, sent_at, text, subject, source, ref, snapshot } = t;
  await q`insert into touches (id, blob_key, lead_id, campaign_id, channel, kind, sent_at, subject, body, source, ref, data)
          values (${id}, ${`${lead_id}/${sent_at}-${id}`}, ${lead_id}, ${campaign_id}, ${channel}, ${kind}, ${sent_at}, ${subject ?? null}, ${text}, ${source}, ${ref ?? null}, ${q.json(snapshot ? { snapshot } : {})})`;
}

/** A lead's full contact history (oldest first) and summary: the twin of leadTouchState. */
export async function leadTouchState(q: Q, cid: string, lid: string): Promise<{ touches: Touch[]; summary: ReturnType<typeof summarizeTouches>; emails_running: boolean; paused_until?: string }> {
  const [r] = await q`select
      (select coalesce(json_agg(x), '[]') from (select id, lead_id, status, sent_at, created_at, step as sequence_position, subject, body_text from emails where campaign_id = ${cid} and lead_id = ${lid} and not is_duplicate) x) as emails,
      (select coalesce(json_agg(x), '[]') from (select * from social_messages where campaign_id = ${cid} and lead_id = ${lid} and not is_duplicate) x) as steps,
      (select coalesce(json_agg(x), '[]') from (select * from touches where lead_id = ${lid}) x) as touches,
      (select coalesce(json_agg(x), '[]') from (select lead_id, original_email_id, is_test, received_at, from_address as "from" from replies
         where lead_id = ${lid} or original_email_id in (select id from emails where lead_id = ${lid})) x) as replies,
      -- F24: social comes after the emails. Same rule as the follow-ups list (socialDueRows): not stopped and an email drafted or sending, or an email follow-up still to come.
      exists (select 1 from leads l where l.id = ${lid} and l.stop_state = 'none' and (
        exists (select 1 from emails e where e.lead_id = l.id and not e.is_duplicate and e.status in ('drafted', 'sending'))
        or exists (select 1 from follow_ups f where f.lead_id = l.id and f.channel = 'email' and f.stopped_reason is null))) as emails_running,
      (select data->>'check_back_on' from leads l where l.id = ${lid} and l.stop_state = 'replied' and l.data->>'reply_status' = 'not_now'
         and l.data->>'check_back_on' > (now() at time zone settings_time_zone())::date::text) as paused_until`;
  const t = (v: unknown) => (typeof v === "string" ? new Date(v).toISOString() : (v as string | undefined));
  const emails = (r.emails as Row[]).map((e) => ({ ...e, sent_at: t(e.sent_at) ?? undefined, created_at: t(e.created_at) ?? undefined, subject: (e.subject as string) ?? undefined, body_text: (e.body_text as string) ?? undefined })) as Parameters<typeof deriveTouches>[0]["emails"];
  const groups = new Map<string, Row[]>();
  for (const s of r.steps as Row[]) (groups.get(s.record_id as string) ?? groups.set(s.record_id as string, []).get(s.record_id as string)!).push({ ...s, sent_at: t(s.sent_at) ?? null });
  const socials = [...groups.values()].map(socialRecord) as unknown as Parameters<typeof deriveTouches>[0]["socials"];
  const stored = (r.touches as Row[]).map((x) => touchOf({ ...x, sent_at: t(x.sent_at) }));
  const replies = (r.replies as Row[]).map((x) => ({ ...x, received_at: t(x.received_at) })) as Array<{ lead_id?: string | null; original_email_id?: string | null; is_test?: boolean; received_at?: string; from?: string | null }>;
  const ownOnly = ownReplyEmailIds(replies.filter((x) => x.original_email_id));
  const replied = (emails as Row[]).some((e) => e.status === "replied" && !ownOnly.has(e.id as string)) || replies.some((x) => x.lead_id === lid && !isTestReply(x));
  const touches = deriveTouches({ lead_id: lid, campaign_id: cid, emails, socials, stored });
  const lastReply = replies.filter((x) => x.lead_id === lid && !isTestReply(x) && x.received_at).map((x) => x.received_at as string).sort().pop() ?? null;
  return {
    ...(r.paused_until ? { paused_until: r.paused_until as string } : {}), touches: touches.map((x) => { const c = { ...x }; delete (c as { snapshot?: unknown }).snapshot; return c; }), summary: summarizeTouches(touches, replied, { at: lastReply, via: "email" }), emails_running: r.emails_running === true };
}

// ── F41 ────────────────────────────────────────────────────────────────────

/** The offer text the reviewer gets: the campaign's, else the Settings one, else the default (as command.ts ~2948). */
export async function offerText(q: Q, cid: string): Promise<string> {
  const [r] = await q`select c.data->>'default_sender_offer' as c_offer, (select data->>'default_sender_offer' from outreach_settings where key = 'settings') as s_offer from campaigns c where c.id = ${cid}`;
  return str(r?.c_offer).trim() || str(r?.s_offer).trim() || DEFAULT_OFFER;
}

// ── Actions ────────────────────────────────────────────────────────────────

function need(p: Row, keys: string[], message: string): void {
  if (keys.some((k) => !p[k])) fail(400, message);
}

/** Item 19: every save, edit, delete or send changes what Today counts. */
const REFRESHES = new Set<SocialAction>(["outreach.social.create", "outreach.social.update", "outreach.social.delete", "outreach.social.mark_sent", "outreach.social.mark_ready"]);

export async function runSocialAction(q: Q, action: SocialAction, p: Row, deps: SocialDeps): Promise<unknown> {
  const out = await socialAction(q, action, p, deps);
  // UAT 4: marking a message sent (or undoing it) changes which channel is under way, so the stored follow-ups are made current at once.
  if (REFRESHES.has(action) && typeof p.lead_id === "string") await refreshForLeads(q, { leadIds: [p.lead_id] }, deps.now?.() ?? new Date());
  return out;
}

async function socialAction(q: Q, action: SocialAction, p: Row, deps: SocialDeps): Promise<unknown> {
  const nowD = deps.now?.() ?? new Date();
  const now = nowD.toISOString();
  if (AI_ACTIONS.includes(action)) return fail(501, AI_501, "moves_to_p4");
  switch (action) {
    case "outreach.social.list": {
      if (!p.campaign_id) fail(400, "campaign_id required");
      const rows = p.lead_id
        ? await q`select s.* from social_messages s join leads l on l.id = s.lead_id where s.campaign_id = ${p.campaign_id as string} and s.lead_id = ${p.lead_id as string} and l.merged_into is null and not s.is_duplicate order by s.lead_id, s.channel, s.step`
        : await q`select s.* from social_messages s join leads l on l.id = s.lead_id where s.campaign_id = ${p.campaign_id as string} and l.merged_into is null and not s.is_duplicate order by s.lead_id, s.channel, s.step`;
      const by = new Map<string, Row[]>();
      for (const r of rows) (by.get(r.record_id as string) ?? by.set(r.record_id as string, []).get(r.record_id as string)!).push(r);
      return [...by.values()].map(socialRecord);
    }

    // P3 run H (A4, "Write message"): a first message written by hand for a lead that has none on this channel yet. Never calls AI:
    // it is saved as "Check this" (code-checked, not reviewed by the AI), the same as an edit. SQL path only.
    case "outreach.social.create": {
      const parts = p.parts as Record<string, unknown> | undefined;
      need(p, ["campaign_id", "lead_id", "channel"], "campaign_id, lead_id and channel required");
      if (!CHANNELS.includes(p.channel as string)) fail(400, "unknown channel");
      if (!parts || typeof parts !== "object" || !Object.values(parts).some((v) => String(v ?? "").trim())) fail(400, "message text required");
      const cid = p.campaign_id as string, lid = p.lead_id as string, channel = p.channel as SocialChannel;
      const lead = await leadRow(q, cid, lid);
      if (!lead || lead.merged_into) return fail(404, "lead not found");
      if (await readRecord(q, cid, lid, channel, true)) fail(409, "This lead already has a message on this channel: edit it instead.", "draft_exists");
      const stop = socialStop(lead, channel, nowD.toISOString().slice(0, 10));
      if (stop) fail(409, `Cannot write a message. ${stop.reason}`, stop.code);
      const kind = channel === "linkedin" ? ["linkedin_person", "linkedin_company"] : [channel];
      const [link] = await q`select url from lead_social_links where lead_id = ${lid} and kind = any(${kind}) order by kind desc limit 1`;
      // UAT 2: no saved page is fine for a message written by hand (the link can be typed on the card later).
      const given = Object.fromEntries(Object.entries(parts!).map(([k, v]) => [k, String(v ?? "").trim()]));
      // UAT 4: saved as the lead's next step on this channel, from what was already sent there (by the app or by hand).
      const sentHere = (await leadTouchState(q, cid, lid)).touches.filter((t) => t.channel === channel).length;
      const later = sentHere === 0 ? null : channel === "linkedin" && sentHere === 1 ? { key: "dm" as const, label: "First message" } : sentHere === 1 ? { key: "follow_up" as const, label: "Follow-up" } : { key: "last" as const, label: "Last message" };
      const type: SocialType = later ? "follow_up_channel" : "first";
      const next: SocialPart[] = later ? [{ ...later, text: Object.values(given).find(Boolean) ?? "" }] : partsToList(channel, given, "first");
      const found = [...precheckSocial(channel, partsMap(next), { type, factCount: 0, factUsed: null } as Parameters<typeof precheckSocial>[2]), ...bodyFindings(channel, partsMap(next), type === "follow_up_channel" && later!.key === "dm" ? "first" : type, resolveInputs((await settings(q)) as Parameters<typeof resolveInputs>[0], ""), lead.name as string | null, await ratingElsewhere(q, cid, lid, channel)).map((x) => x.replace(/^Code check: /, "")), ...(later ? [] : factHits(Object.values(given).join("\n"), lead).map((h) => `${h.label}. ${h.because}`))];
      if (deps.agent) refuseHard([...precheckSocial(channel, partsMap(next), { type, factCount: 0, factUsed: null } as Parameters<typeof precheckSocial>[2]),
        ...bodyFindings(channel, partsMap(next), type, resolveInputs((await settings(q)) as Parameters<typeof resolveInputs>[0], ""), lead.name as string, false, true)]);
      const saved = { id: deps.newId(), campaign_id: cid, lead_id: lid, channel, url: (link?.url as string) ?? "", parts: next, status: "drafted", type, review_status: "check",
        review_reasons: dedupeReasons([`Written by ${deps.agent ? "Claude" : "you"}: not reviewed by the AI.`, ...found.map((f) => `Code check: ${f}`)]),
        reviewed_by: deps.agent ? "code checks" : "you", written_by: deps.agent ? "claude" : "you", created_at: now, updated_at: now } as unknown as Rec;
      await saveRecord(q, saved);
      return socialRecord(await stepRows(q, cid, lid, channel));
    }

    // Item 17 (18 Dec): Lakshmi's "Mark ready". The same free checks as Copy and Send run first: anything they find refuses it
    // (a Ready draft that fails them would be taken back to "Check this" anyway). Editing removes Ready.
    case "outreach.social.mark_ready": {
      need(p, ["campaign_id", "lead_id", "channel"], "campaign_id, lead_id and channel required");
      const rec = await readRecord(q, p.campaign_id as string, p.lead_id as string, p.channel as string, true);
      if (!rec) return fail(404, "message not found");
      if (rec.status === "sent") fail(409, "This message was already sent.", "already_sent");
      const inp = resolveInputs((await settings(q)) as Parameters<typeof resolveInputs>[0], "");
      const refuse = (reasons: string[]) => { if (reasons.length) fail(400, `Not marked ready. Edit it first: ${reasons.join(" | ")}`.slice(0, 500), "blocked_by_checks"); };
      let saved: Rec;
      if (rec.type === "sequence") {
        const open = rec.parts.filter((x) => !x.sent_at && !x.skipped && (!p.part || x.key === p.part));
        if (!open.length) fail(409, "There is nothing unsent to mark ready.", "already_sent");
        const checks = checkSocialSeq(rec.channel, partsMap(rec.parts), inp, { ratingElsewhere: await ratingElsewhere(q, rec.campaign_id, rec.lead_id, rec.channel) });
        refuse(open.flatMap((x) => { const ck = checks.find((c) => c.key === x.key); return ck && ck.status !== "ready" ? ck.reasons : []; }));
        const keys = new Set(open.map((x) => x.key));
        const parts = rec.parts.map((x) => (keys.has(x.key) ? { ...x, review_status: "ready" as const, review_reasons: [] } : x));
        saved = { ...rec, parts, review_status: worst(parts), reviewed_by: "you", updated_at: now } as Rec;
      } else {
        const type = (rec.type ?? "first") as SocialType;
        refuse([...precheckSocial(rec.channel as SocialChannel, partsMap(rec.parts), { type, factCount: (rec.draft_facts as unknown[] | undefined)?.length ?? 0, factUsed: rec.fact_used as number | null | undefined } as Parameters<typeof precheckSocial>[2]),
          ...bodyFindings(rec.channel, partsMap(rec.parts), type, inp).map((x) => x.replace(/^Code check: /, ""))]);
        saved = { ...rec, review_status: "ready", review_reasons: [], reviewed_by: "you", updated_at: now } as Rec;
      }
      await saveRecord(q, saved);
      return socialRecord(await stepRows(q, rec.campaign_id, rec.lead_id, rec.channel));
    }

    case "outreach.social.update": {
      const parts = p.parts as Record<string, unknown> | undefined;
      if (!p.campaign_id || !p.lead_id || !p.channel || !parts) fail(400, "campaign_id, lead_id, channel and parts required");
      if (!CHANNELS.includes(p.channel as string)) fail(400, "unknown channel");
      const rec = await readRecord(q, p.campaign_id as string, p.lead_id as string, p.channel as string, true);
      if (!rec) return fail(404, "message not found");
      if (rec.type !== "sequence" && rec.status === "sent") fail(409, "This message was already sent: it can't be changed.", "already_sent");
      const given = Object.fromEntries(Object.entries(parts!).map(([k, v]) => [k, String(v ?? "")]));
      const by = deps.agent ? "Claude" : "you";
      if (rec.type === "sequence") {
        const inp = resolveInputs((await settings(q)) as Parameters<typeof resolveInputs>[0], "");
        const texts = { ...partsMap(rec.parts), ...given };
        const checks = checkSocialSeq(rec.channel, texts, inp, { ratingElsewhere: await ratingElsewhere(q, rec.campaign_id, rec.lead_id, rec.channel) });
        if (deps.agent) {
          for (const k of Object.keys(given)) if (rec.parts.find((x) => x.key === k)?.sent_at) fail(409, "That step was already sent: it can't be changed.", "already_sent");
          refuseHard(checks.filter((x) => x.key in given).flatMap((x) => x.hits.filter((h) => h.level === "hard").map((h) => `${h.label}. ${h.because}`)));
        }
        const nextParts: SocialPart[] = rec.parts.map((p0) => {
          if (!(p0.key in given) || p0.sent_at) return p0; // a step already sent by hand is history and is not rewritten
          const ck = checks.find((x) => x.key === p0.key)!;
          const st = ck.status === "ready" ? "check" : ck.status;
          return { ...p0, text: String(given[p0.key] ?? "").trim(), review_status: st, review_reasons: dedupeReasons([`Edited by ${by}: not reviewed by the AI.`, ...ck.reasons]) };
        });
        const saved = { ...rec, parts: nextParts, review_status: worst(nextParts), reviewed_by: by, updated_at: now } as Rec;
        await saveRecord(q, saved);
        return socialRecord(await stepRows(q, rec.campaign_id, rec.lead_id, rec.channel));
      }
      const type = (rec.type ?? "first") as SocialType;
      const next: SocialPart[] = type === "first" ? partsToList(rec.channel, { ...partsMap(rec.parts), ...given }, type) : rec.parts.map((x) => ({ key: x.key, label: x.label, text: given[x.key] ?? x.text }));
      const found = [...precheckSocial(rec.channel, partsMap(next), { type, factCount: (rec.draft_facts as unknown[] | undefined)?.length ?? 0, factUsed: rec.fact_used as number | null | undefined } as Parameters<typeof precheckSocial>[2]), ...bodyFindings(rec.channel, partsMap(next), type, resolveInputs((await settings(q)) as Parameters<typeof resolveInputs>[0], "")).map((x) => x.replace(/^Code check: /, ""))];
      if (deps.agent) refuseHard([...precheckSocial(rec.channel, partsMap(next), { type, factCount: (rec.draft_facts as unknown[] | undefined)?.length ?? 0, factUsed: rec.fact_used as number | null | undefined } as Parameters<typeof precheckSocial>[2]),
        ...bodyFindings(rec.channel, partsMap(next), type, resolveInputs((await settings(q)) as Parameters<typeof resolveInputs>[0], ""), null, false, true)]);
      const saved = { ...rec, parts: next, review_status: "check", review_reasons: dedupeReasons([`Edited by ${by}: not reviewed by the AI.`, ...found.map((f) => `Code check: ${f}`)]), reviewed_by: by, updated_at: now } as Rec;
      await saveRecord(q, saved);
      return socialRecord(await stepRows(q, rec.campaign_id, rec.lead_id, rec.channel));
    }

    case "outreach.social.verify": {
      need(p, ["campaign_id", "lead_id", "channel"], "campaign_id, lead_id and channel required");
      const rec = await readRecord(q, p.campaign_id as string, p.lead_id as string, p.channel as string, true);
      if (!rec) return fail(404, "message not found");
      const stop = socialStop(await leadRow(q, rec.campaign_id, rec.lead_id), rec.channel);
      if (stop) return { blocked: true, reasons: [stop.reason], label: (p.part ? rec.parts.find((x) => x.key === p.part)?.label : rec.parts[0]?.label) ?? null };
      const v = await verifyAndSave(q, rec);
      const hit = p.part ? v.blocked.find((b) => b.key === p.part) : v.blocked[0];
      return { blocked: !!hit, reasons: hit?.reasons ?? [], label: hit?.label ?? null };
    }

    case "outreach.social.mark_sent": {
      need(p, ["campaign_id", "lead_id", "channel"], "campaign_id, lead_id and channel required");
      const cid = p.campaign_id as string, lid = p.lead_id as string, channel = p.channel as string;
      if (!CHANNELS.includes(channel)) fail(400, "unknown channel");
      const rec = await readRecord(q, cid, lid, channel, true);
      const part = p.part as string | undefined, touchId = p.touch_id as string | undefined;
      if (p.sent !== false) {
        const stop = socialStop(await leadRow(q, cid, lid), channel);
        if (stop && stop.code !== "paused") fail(409, `Cannot mark this as sent. ${stop.reason}`, stop.code);
      }
      const stored = await storedTouches(q, lid);
      if (part) {
        const base = rec ?? (touchId ? stored.find((t) => t.id === touchId)?.snapshot ?? null : null);
        if (!base || base.type !== "sequence") return fail(404, "message not found");
        const idx = base.parts.findIndex((x) => x.key === part);
        if (idx < 0) fail(400, "unknown step");
        if (p.sent === false) {
          const tid = touchId ?? base.parts[idx].touch_id ?? null;
          if (tid) await q`delete from touches where id = ${tid} and lead_id = ${lid}`;
          const parts2 = base.parts.map((x, i) => (i === idx ? { ...x, sent_at: null, touch_id: null } : x));
          await saveRecord(q, { ...base, parts: parts2, status: "drafted", updated_at: now } as Rec);
          return { undone: true, ...(await leadTouchState(q, cid, lid)) };
        }
        if (!rec) return fail(404, "message not found");
        if (rec.parts[idx].sent_at) return { already: true, ...(await leadTouchState(q, cid, lid)) };
        const bad = (await freeChecks(q, rec)).find((b) => b.key === part);
        if (bad) fail(400, `Cannot mark this as sent: it is Blocked by the free checks (${bad.reasons.join(" | ")}). Edit it first.`);
        const atP = parseSentOn(p.sent_on as string | undefined, nowD);
        if (!atP) return fail(400, "That date is not valid or is in the future.");
        const before = await leadTouchState(q, cid, lid);
        const had = before.touches.some((t) => t.channel === channel && t.sent_at < atP);
        const tp = { ...touchFromSent({ id: deps.newId(), lead_id: lid, campaign_id: cid, channel: channel as TouchChannel, kind: had ? "follow_up" : "first", sent_at: atP, text: rec.parts[idx].text, source: "hq" }), snapshot: rec };
        await writeTouch(q, tp);
        const parts3 = rec.parts.map((x, i) => (i === idx ? { ...x, sent_at: atP, touch_id: tp.id } : x));
        if (parts3.every((x) => x.sent_at || x.skipped)) await q`delete from social_messages where campaign_id = ${cid} and lead_id = ${lid} and channel = ${channel} and not is_duplicate`;
        else await saveRecord(q, { ...rec, parts: parts3, updated_at: now } as Rec);
        await logActivity(q, `Marked ${channel} ${part} as sent (${atP.slice(0, 10)}) for lead ${lid}`, deps);
        return { touch_id: tp.id, ...(await leadTouchState(q, cid, lid)) };
      }
      if (p.sent === false) {
        const tb = touchId ? stored.find((t) => t.id === touchId) : null;
        if (tb) {
          await q`delete from touches where id = ${tb.id} and lead_id = ${lid}`;
          let restored = false;
          if (!rec && tb.snapshot) { await saveRecord(q, { ...tb.snapshot, status: "drafted", sent_at: null, updated_at: now } as Rec); restored = true; }
          await logActivity(q, `Undid a ${channel} message marked as sent for lead ${lid}`, deps);
          return { undone: true, restored, ...(await leadTouchState(q, cid, lid)) };
        }
        if (!rec) return fail(404, "message not found");
        await saveRecord(q, { ...rec, status: "drafted", sent_at: null, parts: rec.parts.map((x) => ({ ...x, sent_at: null })), updated_at: now } as Rec);
        return { undone: true, restored: true, ...(await leadTouchState(q, cid, lid)) };
      }
      if (!rec) return fail(404, "message not found");
      if (rec.status === "sent") return { already: true, ...(await leadTouchState(q, cid, lid)) };
      const at = parseSentOn(p.sent_on as string | undefined, nowD);
      if (!at) return fail(400, "That date is not valid or is in the future.");
      const text = rec.parts.map((x) => x.text).filter(Boolean).join("\n\n");
      const touch = { ...touchFromSent({ id: deps.newId(), lead_id: lid, campaign_id: cid, channel: channel as TouchChannel, kind: rec.type && rec.type !== "first" ? "follow_up" : "first", sent_at: at, text, source: "hq" }), snapshot: rec };
      await writeTouch(q, touch);
      await q`delete from social_messages where campaign_id = ${cid} and lead_id = ${lid} and channel = ${channel} and not is_duplicate`;
      await logActivity(q, `Marked ${channel} message as sent (${at.slice(0, 10)}) for lead ${lid}`, deps);
      return { touch_id: touch.id, ...(await leadTouchState(q, cid, lid)) };
    }

    case "outreach.social.record_hand": {
      need(p, ["campaign_id", "lead_id", "channel"], "campaign_id, lead_id and channel required");
      const cid = p.campaign_id as string, lid = p.lead_id as string, channel = p.channel as string;
      if (!["email", ...CHANNELS].includes(channel)) fail(400, "unknown channel");
      const body = String(p.text ?? "").trim();
      if (!body) fail(400, "Paste or type what you sent.");
      if (body.length > 5000) fail(400, "That message is too long (5000 characters at most).");
      const at = parseSentOn(p.sent_on as string | undefined, nowD);
      if (!at) return fail(400, "That date is not valid or is in the future.");
      const before = await leadTouchState(q, cid, lid);
      const had = before.touches.some((t) => t.channel === channel && t.sent_at < at); // earlier touches decide first or follow-up
      const k = p.kind === "first" || p.kind === "follow_up" ? p.kind : had ? "follow_up" : "first";
      const touch = touchFromSent({ id: deps.newId(), lead_id: lid, campaign_id: cid, channel: channel as TouchChannel, kind: k as Touch["kind"], sent_at: at, text: body, source: "manual" });
      await writeTouch(q, touch);
      // F15: "sent, different text" against an open step of a written run: that step is done, the touch keeps her own text.
      if (typeof p.part === "string" && channel !== "email") {
        const rec = await readRecord(q, cid, lid, channel, true);
        const idx = rec?.type === "sequence" ? rec.parts.findIndex((x) => x.key === p.part && !x.sent_at) : -1;
        if (rec && idx >= 0) {
          const parts = rec.parts.map((x, i) => (i === idx ? { ...x, sent_at: at, touch_id: touch.id, sent_text_differs: true } : x));
          if (parts.every((x) => x.sent_at || x.skipped)) await q`delete from social_messages where campaign_id = ${cid} and lead_id = ${lid} and channel = ${channel} and not is_duplicate`;
          else await saveRecord(q, { ...rec, parts, updated_at: now } as Rec);
        }
      }
      await refreshForLeads(q, { leadIds: [lid] }, nowD); // F1c: a message sent by hand counts in the follow-ups
      await logActivity(q, `Recorded a ${channel} message sent by hand (${at.slice(0, 10)}) for lead ${lid}`, deps);
      return { touch_id: touch.id, ...(await leadTouchState(q, cid, lid)) };
    }

    case "outreach.social.delete": {
      need(p, ["campaign_id", "lead_id", "channel"], "campaign_id, lead_id and channel required");
      await q`delete from social_messages where campaign_id = ${p.campaign_id as string} and lead_id = ${p.lead_id as string} and channel = ${p.channel as string} and sent_at is null and status <> 'sent'`;
      return { deleted: true };
    }

    case "outreach.touch.delete": {
      need(p, ["lead_id", "touch_id"], "lead_id and touch_id required");
      const lid = p.lead_id as string, tid = p.touch_id as string;
      const [t] = await q`select id, campaign_id, source from touches where id = ${tid} and lead_id = ${lid}`;
      if (!t) {
        // An email or a sent social step is history worked out from its own row: it is never deleted here.
        const [e] = /^email-/.test(tid) ? await q`select 1 from emails where id = ${tid.slice(6)} and lead_id = ${lid}` : [];
        if (e || /^social-/.test(tid)) fail(409, "Only a message you recorded by hand can be deleted. Emails and messages HQ wrote stay in the history.", "not_hand_recorded");
        return fail(404, "touch not found");
      }
      if (t.source !== "manual") fail(409, "Only a message you recorded by hand can be deleted. Use Undo on the message to take back \"I sent this\".", "not_hand_recorded");
      await q`delete from touches where id = ${tid} and lead_id = ${lid}`;
      await refreshForLeads(q, { leadIds: [lid] }); // F1c: taking it back takes it out of the follow-ups
      return { deleted: true, ...(t.campaign_id ? await leadTouchState(q, t.campaign_id as string, lid) : {}) };
    }

    case "outreach.lead.touches": {
      need(p, ["campaign_id", "lead_id"], "campaign_id and lead_id required");
      return leadTouchState(q, p.campaign_id as string, p.lead_id as string);
    }
  }
  return fail(400, `Unknown action: ${action}`);
}

/** A History entry, as logActivity writes it (category outreach). */
async function logActivity(q: Q, summary: string, deps: SocialDeps): Promise<void> {
  const id = deps.newId(), at = (deps.now?.() ?? new Date()).toISOString();
  await q`insert into activity (id, blob_key, agent_id, category, summary, details, created_at) values (${id}, ${`${at}-${id}`}, null, 'outreach', ${summary}, '{}', ${at})`;
}

// ── P4 part D3: a message written by the backup writer, saved as the record the page already reads ─────────

/** What the page needs: the parts, each Check this (or Blocked by a hard hit), written by gemini. Never Ready. Replaces nothing that was sent. */
export async function saveWrittenSocial(q: Q, w: { campaign_id: string; lead_id: string; channel: SocialChannel; url: string; type: SocialType; parts: Array<{ key: SocialPart["key"]; text: string; blocked: boolean; reasons: string[] }>; model: string; calls?: number }): Promise<void> {
  const labelled = partsToList(w.channel, Object.fromEntries(w.parts.map((p) => [p.key, p.text])), w.type);
  const seq = w.type === "sequence";
  const parts = labelled.map((p) => {
    const src = w.parts.find((x) => x.key === p.key);
    return seq ? { ...p, review_status: src?.blocked ? ("blocked" as const) : ("check" as const), review_reasons: src?.blocked ? src.reasons : ["Written by the backup writer (Gemini). Read it before sending; it is never marked Ready on its own."] } : p;
  });
  const blocked = w.parts.some((p) => p.blocked);
  const now = new Date().toISOString();
  const rec: Rec = {
    id: `${w.lead_id}-${w.channel}`, campaign_id: w.campaign_id, lead_id: w.lead_id, channel: w.channel, url: w.url, parts, status: "drafted", type: w.type,
    review_status: blocked ? "blocked" : "check",
    review_reasons: blocked ? w.parts.flatMap((p) => p.reasons) : ["Written by the backup writer (Gemini). Read it before sending; it is never marked Ready on its own."],
    written_by: "gemini", written_model_name: w.model, gemini_calls: w.calls ?? null, created_at: now, updated_at: now,
  };
  await saveRecord(q, rec);
  await refreshForLeads(q, { leadIds: [w.lead_id] });
}

/** Whether a record already exists for this lead and channel (the writer job does not write over it). */
export async function socialRecordExists(q: Q, cid: string, lid: string, channel: string): Promise<boolean> {
  return (await stepRows(q, cid, lid, channel)).length > 0;
}
