// P3 run I: the Lead tracker (S4) on Postgres. SQL path only; the old Blobs code has no such actions.
//   outreach.tracker.list    read only. Search, Status, Social, Campaign and the More filters, sort and offset paging are all done by
//                            the database in ONE statement (one round trip), then one statement for the related rows of the side
//                            panel only (outreach.tracker.lead). `ids` gives every matching id (select all matching), `all` every
//                            matching row (export), `facets` the campaign and niche lists for the dropdowns.
//   outreach.tracker.lead    one lead in the full Prospect shape, plus its reply status.
//   Run J: a bounced lead also gets `bounce` ({at, step, key, label, code, real_address}) from its latest bounced email, and a full mailbox reads
//   "Bounced, mailbox full" (a real address: the email still stops, phone and Facebook stay open).
//   outreach.lead.reply_status  Interested / Not now (+ check-back date) / Do not contact / Replied. Her own say-so, any time,
//                            including undoing a Do not contact (also an automatic one).
// A lead is in exactly one Status. First match wins: Not a fit, Do not contact, Interested, Not now, Replied, Bounced,
// Email N sent, No email address, Not emailed yet.
// "Not a fit" = ticked by hand (`excluded`) or the app's own automatic rule. The automatic rule is code (autoNotFit), not SQL,
// so its ids are worked out once from a slim read and kept for 90 seconds (`deps.cache`); the list query then leaves them out.
import { CampaignError } from "./campaigns.ts";
import { leadRecord, type Q } from "./leads.ts";
import { leadFlags } from "./fitflags.ts";
import { campaignSkipCtx, autoNotFit } from "./leadrules.ts";
import { prospectRows } from "./search.ts";
import { refreshForLeads } from "./followups.ts";
import { isJunkEmail } from "../outreach.ts";
import { REPLY_STATUSES, defaultCheckBack, isDateOnly, type ReplyStatus } from "../replysort.ts";
import { bounceReason } from "../bounce.ts";

type Row = Record<string, unknown>;
export type TrackerAction = "outreach.tracker.list" | "outreach.tracker.lead" | "outreach.lead.reply_status";
export const TRACKER_ACTIONS: TrackerAction[] = ["outreach.tracker.list", "outreach.tracker.lead", "outreach.lead.reply_status"];
export type TrackerDeps = { cache?: boolean; now?: () => Date };

const fail = (status: number, message: string): never => { throw new CampaignError(status, message); };
const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : typeof v === "string" ? new Date(v).toISOString() : null);
const likePattern = (q: string) => `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export const STATUSES = ["all_good", "not_emailed", "emailed_no_reply", "all_4_no_reply", "finished", "interested", "not_now", "replied", "bounced", "do_not_contact", "no_email", "not_a_fit"] as const;
export const SOCIAL = ["all", "sent", "page_not_messaged", "none"] as const;
/** A website with no saved website check, or one whose last check failed (item 39). */
const SITE_UNCHECKED = "nullif(btrim(l.website), '') is not null and (l.site_check->>'checked_at' is null or l.site_check->>'error' is not null)";
export const FACEBOOK = ["any", "unchecked", "real", "gone", "not_fit"] as const;
export const HAS = ["linkedin", "facebook", "instagram", "whatsapp", "contact_form", "email", "phone"] as const;
const SORTS = ["gap", "name", "newest", "campaign"] as const;
const SENT = ["sent", "delivered", "opened", "replied", "bounced"]; // "went out", as on the Outreach tiles
const SOCIAL_CHANNELS = ["facebook", "instagram", "linkedin"];
const CAP_ALL = 5000, CAP_IDS = 20000;

// ── Not a fit, worked out by the app's own rules ───────────────────────────

const AUTO_HIDE = ["wholesaler", "lead_gen", "not_home_service", "chain"];
type AutoSets = { hidden: string[]; leadGen: string[] };
let autoCache: { at: number; value: AutoSets } | null = null;

async function autoSets(q: Q, deps: TrackerDeps): Promise<AutoSets> {
  const now = (deps.now?.() ?? new Date()).getTime();
  if (deps.cache && autoCache && now - autoCache.at < 90_000) return autoCache.value;
  // "Contacted" (an email row of any kind, a sent social message, a touch, a real reply, or contacted_at) is what keeps a flagged lead visible.
  const rows = await q`
    select l.*, c.niche as camp_query, c.data->'structured_query' as camp_sq, c.any_trade as camp_any_trade,
      (l.contacted_at is not null
        or exists (select 1 from emails e where e.lead_id = l.id and not e.is_duplicate)
        or exists (select 1 from social_messages m where m.lead_id = l.id and m.status = 'sent')
        or exists (select 1 from touches t where t.lead_id = l.id)
        or exists (select 1 from replies r where r.lead_id = l.id and r.kind = 'person' and not r.is_test)) as contacted_any
    from leads l left join campaigns c on c.id = l.campaign_id
    where l.merged_into is null and not l.excluded and not l.not_fit_kept`;
  const hidden: string[] = [], leadGen: string[] = [];
  for (const r of rows) {
    const lead = leadRecord(r as Row);
    const ctx = campaignSkipCtx({ query: r.camp_query as string, structured_query: r.camp_sq as never, any_trade: r.camp_any_trade as boolean });
    const d = autoNotFit(lead, ctx, r.contacted_any === true);
    if (!d) continue;
    if (d.hide && AUTO_HIDE.includes(d.code)) hidden.push(String(r.id));
    else if (!d.hide && d.code === "lead_gen") leadGen.push(String(r.id));
  }
  const value = { hidden, leadGen };
  if (deps.cache) autoCache = { at: now, value };
  return value;
}
export const clearTrackerCache = () => { autoCache = null; };

// ── The list ───────────────────────────────────────────────────────────────

export type Filters = {
  q: string; status: (typeof STATUSES)[number]; social: (typeof SOCIAL)[number]; campaign: string | null; has: string[]; niche: string | null;
  highGap: boolean; lastDays: number | null; fbChecked: boolean; facebook: (typeof FACEBOOK)[number]; leadGen: boolean; showTest: boolean; siteUnchecked: boolean;
  sort: (typeof SORTS)[number]; dir: "asc" | "desc"; limit: number; offset: number; mode: "page" | "ids" | "all"; facets: boolean;
};

function bool(v: unknown, name: string): boolean {
  if (v === undefined || v === null || v === false) return false;
  if (v === true) return true;
  return fail(400, `${name} must be true or false`);
}

export function checkedFilters(p: Row): Filters {
  const qRaw = p.q == null ? "" : typeof p.q === "string" ? p.q.trim() : fail(400, "q must be text");
  if (qRaw.length > 200) fail(400, "q is too long (200 characters at most)");
  const status = (p.status ?? "all_good") as Filters["status"];
  if (!(STATUSES as readonly string[]).includes(status)) fail(400, `status must be one of: ${STATUSES.join(", ")}`);
  const social = (p.social ?? "all") as Filters["social"];
  if (!(SOCIAL as readonly string[]).includes(social)) fail(400, `social must be one of: ${SOCIAL.join(", ")}`);
  const campaign = p.campaign_id == null || p.campaign_id === "" ? null : typeof p.campaign_id === "string" ? p.campaign_id : fail(400, "campaign_id must be text");
  const has = p.has == null ? [] : Array.isArray(p.has) ? p.has.map(String) : fail(400, "has must be a list");
  for (const h of has) if (!(HAS as readonly string[]).includes(h)) fail(400, `has must be from: ${HAS.join(", ")}`);
  const facebook = (p.facebook ?? "any") as Filters["facebook"];
  if (!(FACEBOOK as readonly string[]).includes(facebook)) fail(400, `facebook must be one of: ${FACEBOOK.join(", ")}`);
  const niche = p.niche == null || p.niche === "" ? null : typeof p.niche === "string" && p.niche.length <= 120 ? p.niche : fail(400, "niche must be text");
  const lastDays = p.last_contact_days == null || p.last_contact_days === "" ? null : [3, 7, 14, 30].includes(p.last_contact_days as number) ? (p.last_contact_days as number) : fail(400, "last_contact_days must be 3, 7, 14 or 30");
  const sort = (p.sort ?? "gap") as Filters["sort"];
  if (!(SORTS as readonly string[]).includes(sort)) fail(400, `sort must be one of: ${SORTS.join(", ")}`);
  const dir = (p.dir ?? (sort === "name" || sort === "campaign" ? "asc" : "desc")) as "asc" | "desc";
  if (dir !== "asc" && dir !== "desc") fail(400, "dir must be asc or desc");
  const limit = p.limit ?? 50;
  if (!(Number.isInteger(limit) && (limit as number) >= 1 && (limit as number) <= 100)) fail(400, "limit must be a whole number from 1 to 100");
  const offset = p.offset ?? 0;
  if (!(Number.isInteger(offset) && (offset as number) >= 0 && (offset as number) <= 1_000_000)) fail(400, "offset must be a whole number, 0 or more");
  const mode = bool(p.all, "all") ? "all" : bool(p.ids, "ids") ? "ids" : "page";
  return {
    q: qRaw, status, social, campaign: campaign as string | null, has, niche: niche as string | null, highGap: bool(p.high_gap, "high_gap"), siteUnchecked: bool(p.site_unchecked, "site_unchecked"), lastDays,
    fbChecked: bool(p.fb_checked, "fb_checked"), facebook, leadGen: bool(p.lead_gen, "lead_gen"), showTest: bool(p.show_test, "show_test"),
    sort, dir, limit: limit as number, offset: offset as number, mode, facets: bool(p.facets, "facets"),
  };
}

/** The one statement, as text and values (a test can explain it). */
export function listSql(f: Filters, auto: AutoSets): { text: string; values: unknown[] } {
  const values: unknown[] = [];
  const p = (v: unknown, cast = "") => { values.push(v); return `$${values.length}${cast}`; };
  const where = ["l.merged_into is null"];
  if (!f.showTest) where.push("not l.is_test");
  if (f.campaign) where.push(`l.campaign_id = ${p(f.campaign)}`);
  if (f.q) where.push(`l.search ilike ${p(likePattern(f.q.toLowerCase()))}`);
  if (f.niche) where.push(`l.category = ${p(f.niche)}`);
  if (f.highGap) where.push("l.gap_score >= 60");
  if (f.siteUnchecked) where.push(SITE_UNCHECKED);
  if (f.fbChecked) where.push("l.data->>'fb_checked' is not null");
  // Facebook, as a choice: a saved page check by its result, or "has a page, not checked yet" (a Facebook link and no check saved).
  if (f.facebook === "unchecked") where.push("l.data->>'fb_checked' is null and exists (select 1 from lead_social_links fl where fl.lead_id = l.id and fl.kind = 'facebook')");
  else if (f.facebook !== "any") where.push(`l.data->'fb_checked'->>'result' = ${p(f.facebook)}`);
  if (f.leadGen) where.push(`l.id = any(${p(auto.leadGen, "::text[]")})`);
  const hidden = p(auto.hidden, "::text[]");
  const nonblank = (col: string) => `nullif(trim(coalesce(${col}, '')), '') is not null`;
  const hasExpr: Record<string, string> = {
    linkedin: "(s.kinds && array['linkedin_company', 'linkedin_person'])",
    facebook: "('facebook' = any(s.kinds))",
    instagram: "('instagram' = any(s.kinds))",
    whatsapp: nonblank("s.whatsapp_url"),
    contact_form: nonblank("s.contact_form_url"),
    email: nonblank("s.email"),
    phone: nonblank("s.phone"),
  };
  const outer: string[] = [];
  if (f.has.length) outer.push(`(${f.has.map((h) => hasExpr[h]).join(" or ")})`);
  if (f.lastDays) outer.push(`greatest(s.email_last_at, s.social_last_at) < now() - ${p(f.lastDays, "::int")} * interval '1 day'`);
  const notFit = "s.not_fit";
  const byStatus: Record<string, string> = {
    all_good: `not ${notFit}`,
    not_a_fit: notFit,
    emailed_no_reply: `s.status_key like 'emailed\\_%'`,
    // Email 4 went out and nothing stopped them: a reply, a bounce, Do not contact and Not a fit each have their own status.
    all_4_no_reply: `s.status_key = 'emailed_4'`,
    finished: `s.status_key = 'emailed_4' and s.social_done`,
  };
  outer.push(byStatus[f.status] ?? `s.status_key = ${p(f.status)}`);
  if (f.status !== "all_good" && f.status !== "not_a_fit") outer.push(`not ${notFit}`);
  if (f.social !== "all") outer.push(`s.social_state = ${p(f.social)}`);
  const dir = f.dir === "asc" ? "asc" : "desc";
  const order = f.sort === "gap" ? `s.gap_score ${dir} nulls last, s.created_at desc, s.id`
    : f.sort === "name" ? `lower(s.name) ${dir} nulls last, s.id`
    : f.sort === "campaign" ? `lower(s.campaign_name) ${dir} nulls last, lower(s.name), s.id`
    : `s.created_at ${dir} nulls last, s.id`;
  const page = f.mode === "page" ? `limit ${p(f.limit, "::int")} offset ${p(f.offset, "::int")}` : `limit ${f.mode === "all" ? CAP_ALL : CAP_IDS}`;
  const text = `
    with s as (
      select b.*,
        case
          when b.not_fit then 'not_a_fit'
          when b.do_not_contact or b.stop_state = 'do_not_contact' then 'do_not_contact'
          when b.stop_state = 'replied' and b.rs = 'interested' then 'interested'
          when b.stop_state = 'replied' and b.rs = 'not_now' then 'not_now'
          when b.stop_state = 'replied' then 'replied'
          when b.stop_state = 'bounced' then 'bounced'
          when b.email_step is not null then 'emailed_' || b.email_step
          when not (${nonblank("b.email")}) then 'no_email'
          else 'not_emailed' end as status_key,
        -- Item 16: after email 4, finished once no social message is unsent and no social follow-up is open.
        (not exists (select 1 from social_messages m where m.lead_id = b.id and not m.is_duplicate and m.status not in ('sent', 'skipped'))
         and not exists (select 1 from follow_ups u where u.lead_id = b.id and u.channel <> 'email' and u.due_date is not null and u.stopped_reason is null)) as social_done,
        case
          when cardinality(b.sent_channels) > 0 then 'sent'
          when b.kinds && array['facebook', 'instagram', 'linkedin_company', 'linkedin_person'] then 'page_not_messaged'
          else 'none' end as social_state
      from (
        select l.id, l.campaign_id, l.name, l.owner_name, l.email, l.phone, l.website, l.gap_score, l.created_at, l.category, l.is_test, (${SITE_UNCHECKED}) as site_unchecked,
          l.stop_state, l.do_not_contact, l.data->>'reply_status' as rs, l.data->>'check_back_on' as check_back_on,
          l.stopped_at, l.do_not_contact_at, l.data->>'stop_channel' as stop_channel, l.data->>'stop_note' as stop_note, sc.dated as sent_dated,
          (l.excluded or l.id = any(${hidden})) as not_fit,
          l.site_check->>'whatsapp_url' as whatsapp_url, l.site_check->>'contact_form_url' as contact_form_url,
          c.name as campaign_name,
          e.step as email_step, e.last_at as email_last_at,
          coalesce(sc.channels, '{}'::text[]) as sent_channels, sc.last_at as social_last_at,
          coalesce(k.kinds, '{}'::text[]) as kinds
        from leads l
        left join campaigns c on c.id = l.campaign_id
        left join (select lead_id, max(step) filter (where status = any(${p(SENT, "::text[]")})) as step, max(sent_at) filter (where status = any(${p(SENT, "::text[]")})) as last_at
                   from emails where not is_duplicate group by lead_id) e on e.lead_id = l.id
        left join (select lead_id, array_agg(channel order by channel) as channels, max(at) as last_at, json_object_agg(channel, at) as dated from (
                   select lead_id, channel, max(at) as at from (
                     select lead_id, channel, sent_at as at from social_messages where status = 'sent' and not is_duplicate and channel = any(${p(SOCIAL_CHANNELS, "::text[]")})
                     union all select lead_id, channel, sent_at as at from touches where channel = any(${p(SOCIAL_CHANNELS, "::text[]")})) x group by lead_id, channel) y group by lead_id) sc on sc.lead_id = l.id
        left join (select lead_id, array_agg(kind) as kinds from lead_social_links group by lead_id) k on k.lead_id = l.id
        where ${where.join(" and ")}
      ) b
    ), f as (select * from s where ${outer.join(" and ")})
    select
      (select count(*)::int from f) as total,
      ${f.mode === "ids"
        ? `(select coalesce(json_agg(x.id), '[]') from (select s.id from f s order by ${order} ${page}) x) as ids, '[]'::json as rows`
        : `'[]'::json as ids, (select coalesce(json_agg(x), '[]') from (
             select s.id, s.campaign_id, s.campaign_name, s.name, s.owner_name, s.email, s.phone, s.website, s.gap_score, s.created_at, s.is_test, s.site_unchecked,
                    s.status_key, s.social_done, s.email_step, s.social_state, s.sent_channels, s.rs, s.check_back_on, s.stop_state, s.stopped_at, s.do_not_contact_at, s.stop_channel, s.stop_note, s.sent_dated, s.email_last_at, s.whatsapp_url, s.contact_form_url,
                    greatest(s.email_last_at, s.social_last_at) as last_contact_at,
                    (select coalesce(json_object_agg(k.kind, k.url), '{}'::json) from lead_social_links k where k.lead_id = s.id) as social_links
             from f s order by ${order} ${page}) x) as rows`}`;
  return { text, values };
}

const CHANNEL_NAME: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", linkedin: "LinkedIn" };
const STATUS_LABEL: Record<string, string> = {
  not_emailed: "Not emailed yet", interested: "Interested", not_now: "Not now", replied: "Replied", bounced: "Bounced",
  do_not_contact: "Do not contact", no_email: "No email address", not_a_fit: "Not a fit",
};
const AFTER_4 = (done: boolean) => (done ? "Finished: no reply" : "All 4 emails sent, no reply");
export const statusLabel = (key: string, socialDone?: boolean): string => (key === "emailed_4" && socialDone !== undefined ? AFTER_4(socialDone) : key.startsWith("emailed_") ? `Email ${key.slice(8)} sent` : STATUS_LABEL[key] ?? key);
const socialLabel = (state: string, channels: string[]): string =>
  state === "sent" ? `${channels.map((c) => CHANNEL_NAME[c] ?? c).sort().join(" + ")} sent` : state === "page_not_messaged" ? "Has page, not messaged" : "No social page";

const day = (v: unknown): string => new Date(String(v)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** A stopped lead in one line, in date order (item 33b): "Facebook sent 10 Dec · Do not contact 12 Dec". */
function stopLine(r: Row, status: string): string | null {
  if (!r.stop_state || r.stop_state === "none") return null;
  const stoppedAt = r.stop_state === "do_not_contact" ? r.do_not_contact_at ?? r.stopped_at : r.stopped_at;
  if (!stoppedAt) return null;
  const events: Array<{ at: unknown; what: string }> = Object.entries((r.sent_dated as Row | null) ?? {}).map(([c, at]) => ({ at, what: `${CHANNEL_NAME[c] ?? c} sent` }));
  if (r.email_step !== null && r.email_step !== undefined && r.email_last_at) events.push({ at: r.email_last_at, what: `Email ${r.email_step} sent` });
  const sorted = events.sort((a, b) => Date.parse(String(a.at)) - Date.parse(String(b.at)));
  return [...sorted, { at: stoppedAt, what: statusLabel(status) }].map((e) => `${e.what} ${day(e.at)}`).join(" · ");
}

function trackerRow(r: Row): Row {
  const links = { ...((r.social_links as Row) ?? {}) } as Record<string, string>;
  const all: Record<string, string | null> = {
    facebook: links.facebook ?? null, instagram: links.instagram ?? null, linkedin: links.linkedin_company ?? links.linkedin_person ?? null,
    whatsapp: (r.whatsapp_url as string | null) || null, contact_form: (r.contact_form_url as string | null) || null, website: (r.website as string | null) || null,
  };
  const email = typeof r.email === "string" && r.email && !isJunkEmail(r.email) ? r.email : null;
  const channels = ((r.sent_channels as string[]) ?? []).filter(Boolean);
  const status = String(r.status_key);
  return {
    id: r.id, campaign_id: r.campaign_id ?? null, campaign_name: r.campaign_name ?? null, name: r.name ?? null, owner_name: r.owner_name ?? null,
    email, phone: (r.phone as string | null) || null, website: all.website, gap_score: r.gap_score === null || r.gap_score === undefined ? null : Number(r.gap_score),
    site_unchecked: r.site_unchecked === true, is_test: r.is_test === true, created_at: iso(r.created_at),
    status, status_label: statusLabel(status, r.social_done === true), email_step: (r.email_step as number | null) ?? null,
    social_state: r.social_state, social_label: socialLabel(String(r.social_state), channels), social_channels: channels,
    links: Object.fromEntries(Object.entries(all).filter(([, v]) => v)),
    reply_status: status === "interested" || status === "not_now" ? status : status === "replied" ? "replied" : status === "do_not_contact" ? "do_not_contact" : null,
    check_back_on: status === "not_now" ? (r.check_back_on as string | null) ?? null : null,
    last_contact_at: iso(r.last_contact_at),
    stop_line: stopLine(r, status),
    ...(status === "do_not_contact" ? { stop_channel: (r.stop_channel as string | null) ?? null, stop_note: (r.stop_note as string | null) ?? null, stop_date: iso(r.do_not_contact_at ?? r.stopped_at) } : {}),
  };
}

async function facetsOf(q: Q): Promise<Row> {
  const [camps, niches] = await Promise.all([
    q`select id, name from campaigns order by created_at desc nulls last, id`,
    q`select category from leads where merged_into is null and nullif(trim(category), '') is not null group by category order by count(*) desc, category limit 200`,
  ]);
  return { campaigns: camps.map((c) => ({ id: c.id, name: c.name ?? c.id })), niches: niches.map((n) => n.category) };
}

// ── Bounce reasons (P3 run J) ──────────────────────────────────────────────

/** The latest bounced email of each lead, as the plain reason (lib/bounce.ts). A lead stopped as bounced with no bounced email of its own (a bounce report) says "Reason not recorded". */
async function bounceInfo(q: Q, leadIds: string[]): Promise<Map<string, Row>> {
  const out = new Map<string, Row>();
  if (!leadIds.length) return out;
  const rows = await q`select distinct on (e.lead_id) e.lead_id, e.step, e.bounced_at, e.bounce_type, e.bounce_sub_type, e.bounce_code
    from emails e where e.lead_id = any(${leadIds}) and e.status = 'bounced' and not e.is_duplicate
    order by e.lead_id, e.bounced_at desc nulls last, e.step desc`;
  const stopped = await q`select id, stopped_at from leads where id = any(${leadIds}) and stop_state = 'bounced'`;
  const at = new Map(stopped.map((l) => [String(l.id), l.stopped_at]));
  for (const r of rows) {
    if (!at.has(String(r.lead_id))) continue; // the address changed since: no longer bounced
    const why = bounceReason({ type: r.bounce_type as string | null, sub_type: r.bounce_sub_type as string | null, code: r.bounce_code as string | null });
    out.set(String(r.lead_id), { at: iso(r.bounced_at) ?? iso(at.get(String(r.lead_id))), step: Number(r.step) || null, key: why.key, label: why.label, code: why.code, real_address: why.real_address });
  }
  for (const [id, when] of at) if (!out.has(id)) out.set(id, { at: iso(when), step: null, key: "unknown", label: "Reason not recorded", code: null, real_address: false });
  return out;
}
const bouncedLabel = (b: Row | undefined): string => (b?.key === "mailbox_full" ? "Bounced, mailbox full" : "Bounced");

export async function list(q: Q, params: Row, deps: TrackerDeps = {}): Promise<Row> {
  const f = checkedFilters(params);
  const auto = await autoSets(q, deps);
  const { text, values } = listSql(f, auto);
  const [[r], facets] = await Promise.all([q.unsafe(text, values as never[]), f.facets ? facetsOf(q) : Promise.resolve(undefined)]);
  const total = Number(r.total);
  if (f.mode === "ids") return { ids: r.ids as string[], total };
  const rows = (r.rows as Row[]).map(trackerRow);
  const bounced = await bounceInfo(q, rows.filter((x) => x.status === "bounced").map((x) => String(x.id)));
  for (const x of rows) if (x.status === "bounced") { const b = bounced.get(String(x.id)); x.bounce = b ?? null; x.status_label = bouncedLabel(b); }
  return { rows, total, offset: f.offset, limit: f.limit, ...(facets ? { facets } : {}) };
}

// ── One lead for the side panel ────────────────────────────────────────────

const replyStatusOf = (l: Row): { reply_status: ReplyStatus | null; check_back_on: string | null } => {
  const data = (l.data as Row) ?? {};
  if (l.do_not_contact === true || l.stop_state === "do_not_contact") return { reply_status: "do_not_contact", check_back_on: null };
  if (l.stop_state !== "replied") return { reply_status: null, check_back_on: null };
  const s = data.reply_status;
  return { reply_status: s === "interested" || s === "not_now" ? s : "replied", check_back_on: s === "not_now" ? (data.check_back_on as string | null) ?? null : null };
};

export async function lead(q: Q, params: Row): Promise<Row> {
  const id = params.lead_id;
  if (typeof id !== "string" || !id) fail(400, "lead_id required");
  const [row] = await q`select * from leads where id = ${id as string} and merged_into is null`;
  if (!row) fail(404, "lead not found");
  const [pr] = await prospectRows(q, [row]);
  const bounce = row.stop_state === "bounced" ? (await bounceInfo(q, [id as string])).get(id as string) ?? null : null;
  const extra = (row.data as Row | null) ?? {};
  return { ...pr, category: row.category ?? null, city: row.city ?? extra.city ?? null, note: extra.note ?? null, fit_flags: leadFlags(leadRecord(row)), ...replyStatusOf(row), bounce, ...(bounce ? { status_label: bouncedLabel(bounce) } : {}) };
}

const STOP_CHANNELS = ["email", "facebook", "instagram", "linkedin", "phone"];

// ── Reply status ───────────────────────────────────────────────────────────

export async function setReplyStatus(q: Q, params: Row, deps: TrackerDeps = {}): Promise<Row> {
  const { status, check_back_on } = params;
  if (typeof params.lead_id !== "string" || !params.lead_id) fail(400, "lead_id required");
  const lead_id = params.lead_id as string;
  if (!(REPLY_STATUSES as readonly unknown[]).includes(status)) fail(400, `status must be one of: ${REPLY_STATUSES.join(", ")}`);
  const st = status as ReplyStatus;
  const now = deps.now?.() ?? new Date();
  // Where they said no (item 33e): kept with the lead, shown on its row. It changes nothing about who is blocked.
  const channel = params.stop_channel === undefined || params.stop_channel === "" ? null : params.stop_channel;
  if (channel !== null && !STOP_CHANNELS.includes(channel as string)) fail(400, `stop_channel must be one of: ${STOP_CHANNELS.join(", ")}`);
  const note = typeof params.stop_note === "string" ? params.stop_note.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  const where = { ...(channel ? { stop_channel: channel as string } : {}), ...(note ? { stop_note: note } : {}) };
  let back: string | null = null;
  if (st === "not_now") {
    const [{ today }] = await q`select (now() at time zone settings_time_zone())::date::text as today`;
    back = check_back_on === undefined || check_back_on === null || check_back_on === "" ? defaultCheckBack(new Date(`${today as string}T12:00:00Z`)) : isDateOnly(check_back_on) ? (check_back_on as string) : fail(400, "check_back_on must be a date like 2027-03-04");
    if (back < (today as string)) fail(400, "The check-back date can't be in the past.");
  }
  const [lead] = await q`select id, email_key, stop_state, do_not_contact from leads where id = ${lead_id} and merged_into is null for update`;
  if (!lead) fail(404, "lead not found");
  let draftsRemoved: number | undefined;
  if (st === "do_not_contact") {
    // The same as an opt-out reply: this lead and every lead on its address, unsent drafts removed (sent emails stay).
    const hit = await q`update leads set do_not_contact = true, status = 'do_not_contact', do_not_contact_at = ${now}, do_not_contact_reason = 'marked by hand',
                          stop_state = 'do_not_contact', stop_reason = coalesce(nullif(stop_reason, ''), 'marked by hand'), stopped_at = coalesce(stopped_at, ${now}),
                          data = (data - 'reply_status' - 'check_back_on' - 'stop_channel' - 'stop_note') || ${q.json(where as never)}, updated_at = ${now}
                        where id = ${lead_id} or (${lead.email_key as string | null}::text is not null and email_key = ${lead.email_key as string | null}) returning id`;
    const ids = hit.map((r) => String(r.id));
    draftsRemoved = ids.length ? (await q`delete from emails where lead_id = any(${ids}::text[]) and status = 'drafted' returning 1`).length : 0;
  } else {
    // Interested, Not now and Replied all stop cold outreach (stop_state replied). Choosing one also lifts a Do not contact.
    const extra = st === "replied" ? {} : st === "interested" ? { reply_status: "interested" } : { reply_status: "not_now", check_back_on: back };
    await q`update leads set do_not_contact = false, do_not_contact_at = null, do_not_contact_reason = null,
              status = case when status = 'do_not_contact' then null else status end,
              stop_state = 'replied', stop_reason = case when stop_state = 'replied' then stop_reason else 'sorted by hand' end,
              stopped_at = coalesce(stopped_at, ${now}),
              data = ((data - 'reply_status' - 'check_back_on' - 'do_not_contact_reply_id' - 'stop_channel' - 'stop_note') || ${q.json(extra as never)}), updated_at = ${now}
            where id = ${lead_id}`;
  }
  await q`insert into activity (id, blob_key, agent_id, category, summary, details, created_at) values (${`rs-${lead_id}-${now.getTime()}`}, ${`${now.toISOString()}-rs-${lead_id}`}, null, 'outreach', ${`Marked lead ${lead_id} as ${st.replace(/_/g, " ")}`}, '{}', ${now})`;
  await refreshForLeads(q, { leadIds: [lead_id], emailKeys: st === "do_not_contact" ? [lead.email_key as string | null] : [] }, now);
  const [after] = await q`select stop_state, do_not_contact from leads where id = ${lead_id}`;
  return { lead_id, reply_status: st, check_back_on: back, stop_state: after.stop_state, do_not_contact: after.do_not_contact === true, ...(draftsRemoved === undefined ? {} : { drafts_removed: draftsRemoved }) };
}

export async function runTrackerAction(q: Q, action: TrackerAction, params: Row, deps: TrackerDeps = {}): Promise<unknown> {
  switch (action) {
    case "outreach.tracker.list": return list(q, params, deps);
    case "outreach.tracker.lead": return lead(q, params);
    case "outreach.lead.reply_status": return setReplyStatus(q, params, deps);
  }
  return fail(400, `Unknown action: ${action}`);
}
