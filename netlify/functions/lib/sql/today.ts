// P3 run H (S1): what the Today screen and the menu badge read, on Postgres (used when DATA_BACKEND=sql). Both actions only
// look: they run inside a read-only transaction in the tests, so neither can rewrite `follow_ups` the way followups.list does.
//   - outreach.menu.counts: three numbers for the menu (follow-ups due, replies waiting, approvals waiting). One statement. Run J: "replies waiting"
//     = persons' replies whose lead is not sorted yet (lib/sql/replywaiting.ts, the one reader the Inbox filter uses too).
//   - outreach.today: replies waiting, follow-ups due and overdue, today's send plan in three groups (ready / not marked
//     ready / blocked, each with its reason and the business name), social drafts by channel with the text ready to copy,
//     send approvals waiting for Lakshmi, and alerts. The ready group is what planSend (plan_send) answers, minus test leads.
//     Run H fixes: `tiles` (the four Today tiles) and test leads / archived campaigns left out of the plan groups.
//   - outreach.stats: the eight tiles on the Outreach page, from one read-only statement.
// Follow-up counts come from the stored `follow_ups` rows, which every write to a lead or message keeps current (refreshForLeads).
import { CampaignError } from "./campaigns.ts";
import { formPosts } from "./formposts.ts";
import type { Q } from "./leads.ts";
import { leadStatusSql, personSql, waitingCount } from "./replywaiting.ts";

type Row = Record<string, unknown>;
export type TodayAction = "outreach.menu.counts" | "outreach.today" | "outreach.stats";
export const TODAY_ACTIONS: TodayAction[] = ["outreach.menu.counts", "outreach.today", "outreach.stats"];
export type TodayDeps = { ownAddresses: string[] };

const iso = (v: unknown): string | null => (v instanceof Date ? v.toISOString() : typeof v === "string" ? new Date(v).toISOString() : null);
const LIST_CAP = 50;
const CHANNELS = ["facebook", "instagram", "linkedin"] as const;

export async function runTodayAction(q: Q, action: TodayAction, params: Row, deps: TodayDeps): Promise<unknown> {
  switch (action) {
    case "outreach.menu.counts": return menuCounts(q);
    case "outreach.today": return today(q, params, deps);
    case "outreach.stats": return stats(q);
  }
}

/**
 * The follow-up numbers, in ONE place so the menu badge and Today always agree (run I): email follow-ups due (the stored email rows
 * plus Check backs whose date has come), and social messages due (the stored social rows plus a Ready first message whose lead has no
 * email left to go). The badge is email_due + social_due.total; the Today tiles show the same two numbers.
 */
async function followCounts(q: Q) {
  const [[fu], [cb], due] = await Promise.all([
    q`select
        count(*) filter (where f.channel = 'email' and f.due_date <= t.d)::int as email_due,
        count(*) filter (where f.channel <> 'email' and f.due_date <= t.d)::int as social_due,
        count(*) filter (where f.due_date < t.d)::int as overdue,
        count(*) filter (where f.channel = 'email' and f.due_date < t.d)::int as email_late
      from follow_ups f join leads l on l.id = f.lead_id, (select (now() at time zone settings_time_zone())::date as d) t
      where f.stopped_reason is null and f.due_date is not null and l.merged_into is null and not l.excluded`,
    // "Not now" leads come back on their check-back date (they are stopped, so they have no follow_ups rows).
    q`select count(*)::int as due, count(*) filter (where l.data->>'check_back_on' < t.d::text)::int as late
      from leads l, (select (now() at time zone settings_time_zone())::date as d) t
      where l.merged_into is null and not l.excluded and not l.do_not_contact and l.stop_state = 'replied'
        and l.data->>'reply_status' = 'not_now' and l.data->>'check_back_on' <= t.d::text`,
    socialDueRows(q),
  ]);
  const seen = new Set<string>();
  const n = { facebook: 0, instagram: 0, linkedin: 0 } as Record<string, number>;
  for (const r of due) { const k = `${r.lead_id}/${r.channel}`; if (!seen.has(k)) { seen.add(k); n[r.channel as string] = (n[r.channel as string] ?? 0) + 1; } }
  const social_due = { total: n.facebook + n.instagram + n.linkedin, facebook: n.facebook, instagram: n.instagram, linkedin: n.linkedin };
  return {
    email_due: (fu.email_due as number) + (cb.due as number), social_due,
    overdue: (fu.overdue as number) + (cb.late as number), email_late: (fu.email_late as number) + (cb.late as number),
  };
}

/**
 * The social messages due, ONE reader for the menu badge, the Today tiles and the Follow-ups Social tab (run I fixes): by the social
 * follow-up dates (stored rows, src = 'follow'), plus a Ready first message whose lead has no email left to go (src = 'first',
 * with the message itself, so the Follow-ups page can list it). Social comes after the emails: a lead still in its email sequence
 * (an email drafted or sending, or another email step coming) is not counted on any channel. One lead and channel is one row.
 */
export async function socialDueRows(q: Q): Promise<Row[]> {
  const rows = (await q`with t as (select (now() at time zone settings_time_zone())::date as d),
    in_seq as (
      select l.id from leads l
      where l.stop_state = 'none' and (
        exists (select 1 from emails e where e.lead_id = l.id and not e.is_duplicate and e.status in ('drafted', 'sending'))
        or exists (select 1 from follow_ups f where f.lead_id = l.id and f.channel = 'email' and f.stopped_reason is null))
    ),
    due as (
      select 'follow'::text as src, f.lead_id, f.channel, null::text as step_key, null::text as label, null::text as body, null::text as campaign_id,
             null::text as name, null::text as campaign_name, 1 as step
      from follow_ups f join leads l on l.id = f.lead_id, t
      where f.channel <> 'email' and f.stopped_reason is null and f.due_date is not null and f.due_date <= t.d
        and l.merged_into is null and not l.excluded and l.stop_state not in ('do_not_contact', 'replied')
      union all
      (select distinct on (m.lead_id, m.channel) 'first'::text, m.lead_id, m.channel, m.step_key, m.label, m.body, m.campaign_id, l.name, c.name, m.step
      from social_messages m join leads l on l.id = m.lead_id left join campaigns c on c.id = m.campaign_id
      where m.status = 'drafted' and not m.is_duplicate and not m.skipped and m.review_status = 'ready'
        and l.merged_into is null and not l.excluded and l.stop_state not in ('do_not_contact', 'replied')
        and not exists (select 1 from social_messages s2 where s2.lead_id = m.lead_id and s2.channel = m.channel and s2.sent_at is not null)
        -- UAT 4: only the run's FIRST part (step 1) is a first message, and only when that part itself is Ready. One channel at a time:
        -- nothing new starts while any social channel of this lead has a step still to come (a follow_ups row that is not stopped).
        and m.step = 1
        and not exists (select 1 from follow_ups r where r.lead_id = m.lead_id and r.channel <> 'email' and r.stopped_reason is null)
      order by m.lead_id, m.channel, m.step)
    )
    select * from due where lead_id not in (select id from in_seq)`) as unknown as Row[];
  return rows;
}

async function menuCounts(q: Q) {
  const [fc, [r]] = await Promise.all([followCounts(q), q`select
      (select count(*) from replies r left join leads l on l.id = r.lead_id where ${personSql(q)} and ${leadStatusSql(q)} = 'not_sorted')::int as replies_waiting,
      (select count(*) from approvals where status = 'pending' and expires_at > now())::int as approvals_pending`]);
  return { followups_due: fc.email_due + fc.social_due.total, replies_waiting: r.replies_waiting as number, approvals_pending: r.approvals_pending as number };
}

const STOP_TEXT: Record<string, string> = {
  do_not_contact: "Do not contact: this lead asked not to be emailed",
  replied: "This lead already replied, so no more emails go out",
  bounced: "This address bounced, so email stops",
};
const reasonText = (reasons: unknown): string => (Array.isArray(reasons) ? reasons.map(String).filter(Boolean).join("; ") : "");

/** Today's "Ready to send": the plan (by the same function planSend uses) without test leads. Shared with the connector. */
export async function readyPlan(q: Q, forDay: string, ownAddresses: string[]) {
  // The plan, by the same function planSend uses.
  const [{ pl }] = await q`select plan_send(${forDay}::date, ${ownAddresses}::text[], null) as pl`;
  const plan = pl as Row & { items: Array<Row>; eligible?: number };
  const planned = plan.items ?? [];
  const names = planned.length
    ? await q`select e.id, l.name as business, l.is_test, c.name as campaign_name from emails e join leads l on l.id = e.lead_id left join campaigns c on c.id = e.campaign_id where e.id = any(${planned.map((i) => String(i.email_id))})`
    : [];
  const nameOf = new Map((names as unknown as Row[]).map((r) => [String(r.id), r]));
  // Test leads are never part of Today's plan (plan_send itself leaves them out since migration 0025; this is a second guard).
  const ready = planned.filter((i) => nameOf.get(String(i.email_id))?.is_test !== true).map((i) => ({ email_id: i.email_id, campaign_id: i.campaign_id, lead_id: i.lead_id, step: i.step, kind: i.kind,
    business: nameOf.get(String(i.email_id))?.business ?? null, campaign_name: nameOf.get(String(i.email_id))?.campaign_name ?? null }));
  return { plan, ready };
}

/** Unsent drafts that are not in the plan (grp 'not_ready' or 'blocked'), numbered per group, a page at a time. Shared with the connector. */
export async function draftRows(q: Q, forDay: string, limit: number, offset: number): Promise<Row[]> {
  return (await q`
    with d as (
      select e.id as email_id, e.campaign_id, c.name as campaign_name, e.lead_id, l.name as business, e.step, e.review_status, e.review_reasons,
             l.stop_state, l.do_not_contact, e.created_at,
             case when l.stop_state <> 'none' or l.do_not_contact or e.review_status = 'blocked' then 'blocked'
                  when e.review_status is null or e.review_status = 'check' then 'not_ready' end as grp
      from emails e join leads l on l.id = e.lead_id left join campaigns c on c.id = e.campaign_id
      where e.status = 'drafted' and not e.is_duplicate and l.merged_into is null and not l.excluded and not l.is_test
        and c.archived_at is null
        and (e.step = 1 or exists (select 1 from follow_ups f where f.email_id = e.id and f.stopped_reason is null
                                     and f.due_date <= ${forDay}::date))
    ), g as (
      select d.*, row_number() over (partition by grp order by created_at, email_id) as rn, count(*) over (partition by grp) as total
      from d where grp is not null
    )
    select * from g where rn > ${offset} and rn <= ${offset + limit} order by grp, rn`) as unknown as Row[];
}

/** Why a draft is not going: the Today page's words. */
export const draftShape = (r: Row) => {
  const stop = String(r.stop_state) !== "none" ? STOP_TEXT[String(r.stop_state)] : r.do_not_contact ? STOP_TEXT.do_not_contact : null;
  const why = reasonText(r.review_reasons);
  const reason = stop ?? (r.review_status === "blocked" ? `Blocked${why ? `: ${why}` : ""}` : r.review_status === "check" ? `Check this${why ? `: ${why}` : ""}` : "Not checked yet");
  return { email_id: r.email_id, campaign_id: r.campaign_id, campaign_name: r.campaign_name, lead_id: r.lead_id, business: r.business, step: r.step, reason };
};

async function today(q: Q, p: Row, deps: TodayDeps) {
  const day = p.day;
  if (day !== undefined && (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(`${day}T12:00:00Z`)))) throw new CampaignError(400, "day must be a date like 2026-12-01");
  const [zone] = await q`select settings_time_zone() as tz, (now() at time zone settings_time_zone())::date::text as d`;
  const forDay = (day as string | undefined) ?? (zone.d as string);

  const { plan, ready } = await readyPlan(q, forDay, deps.ownAddresses);
  const drafts = await draftRows(q, forDay, LIST_CAP, 0);
  const group = (g: string) => drafts.filter((r) => r.grp === g);
  const total = (g: string) => Number(group(g)[0]?.total ?? 0);

  const rep = { n: await waitingCount(q) }; // run J: one shared reader (lib/sql/replywaiting.ts)
  const replyRows = (await q`select r.id, r.lead_id, r.campaign_id, l.name as business, r.from_address, r.subject, r.received_at
    from replies r left join leads l on l.id = r.lead_id
    where ${personSql(q)} and ${leadStatusSql(q)} = 'not_sorted' order by r.received_at desc nulls last, r.id limit 10`) as unknown as Row[];

  const fc = await followCounts(q);
  const { social_due } = fc;
  // UAT 4: forms filled in through a lead's personal link in the last 7 days. The lead is already Interested, so it is not a "waiting reply".
  const forms = (await formPosts(q, { days: 7, limit: 10 })).map((f) => ({ id: f.id, lead_id: f.lead_id, business: f.business, subject: f.subject, received_at: f.received_at }));

  const bySocial = (await q`select m.channel, count(distinct m.record_id)::int as drafts, count(distinct m.record_id) filter (where m.review_status = 'ready')::int as ready
    from social_messages m join leads l on l.id = m.lead_id
    where m.status = 'drafted' and not m.is_duplicate and not m.skipped and l.merged_into is null and not l.excluded and l.stop_state not in ('do_not_contact', 'replied')
    group by m.channel`) as unknown as Row[];
  const by_channel: Record<string, { drafts: number; ready: number }> = {};
  for (const ch of CHANNELS) { const r = bySocial.find((x) => x.channel === ch); by_channel[ch] = { drafts: (r?.drafts as number) ?? 0, ready: (r?.ready as number) ?? 0 }; }
  const socialReady = (await q`select * from (
      select distinct on (m.record_id) m.record_id, m.campaign_id, m.lead_id, m.channel, m.step_key, m.label, m.body, m.url, l.name as business, c.name as campaign_name, m.created_at
      from social_messages m join leads l on l.id = m.lead_id left join campaigns c on c.id = m.campaign_id
      where m.status = 'drafted' and not m.is_duplicate and not m.skipped and m.review_status = 'ready' and l.merged_into is null and not l.excluded
        and l.stop_state not in ('do_not_contact', 'replied')
        -- UAT 4: a run with nothing sent yet is offered by its first step only, and not while another channel is under way.
        and (m.type in ('follow_up_channel', 'follow_up_email') or exists (select 1 from social_messages s2 where s2.record_id = m.record_id and s2.sent_at is not null)
          or (m.step = 1
            and not exists (select 1 from follow_ups r where r.lead_id = m.lead_id and r.channel <> 'email' and r.stopped_reason is null)))
      order by m.record_id, m.step) x order by x.created_at desc nulls last, x.record_id limit 20`) as unknown as Row[];

  const approvals = ((await q`select id, kind, requested_by, summary, jsonb_array_length(items) as n, expires_at from approvals
    where status = 'pending' and expires_at > now() order by expires_at desc limit 20`) as unknown as Row[]).map((a) => ({
    id: a.id, kind: a.kind, count: a.n as number, day: ((a.summary as Row | null)?.day as string | undefined) ?? null,
    requested_by: String(a.requested_by ?? "").startsWith("connector") ? "Claude (connector)" : "Alcance", expires_at: iso(a.expires_at) }));

  // Alerts: things that need a look. Level warn = look soon, bad = something is not working.
  const alerts: Array<{ kind: string; level: "warn" | "bad"; text: string; link?: string }> = [];
  const jobs = (await q`select j.campaign_id, c.name, j.kind, extract(epoch from (now() - coalesce(j.progress_at, j.started_at)))::int as secs
    from campaign_jobs j join campaigns c on c.id = j.campaign_id
    where j.status = 'running' and coalesce(j.progress_at, j.started_at) < now() - interval '15 minutes' order by 4 desc limit 10`) as unknown as Row[];
  for (const j of jobs) alerts.push({ kind: "stuck_job", level: "warn", text: `Campaign "${String(j.name)}": the ${String(j.kind)} job has not moved for ${Math.round(Number(j.secs) / 60)} minutes`, link: `/outreach/${String(j.campaign_id)}` });
  const [h] = await q`select
      (select count(*)::int from emails where status = 'sending' and updated_at < now() - interval '10 minutes') as stuck_sending,
      (select count(*)::int from emails where status = 'failed' and updated_at > now() - interval '24 hours') as failed_24h,
      exists (select 1 from emails where sent_at > now() - interval '3 days') as sent_recently,
      exists (select 1 from webhook_events where received_at > now() - interval '3 days') as webhook_recently,
      (select max(received_at) from webhook_events) as last_webhook`;
  if ((h.stuck_sending as number) > 0) alerts.push({ kind: "stuck_sending", level: "bad", text: `${h.stuck_sending} email${h.stuck_sending === 1 ? " is" : "s are"} stuck in "sending". They may have gone out, so they are not sent again by themselves` });
  if ((h.failed_24h as number) > 0) alerts.push({ kind: "failed_sends", level: "warn", text: `${h.failed_24h} email${h.failed_24h === 1 ? "" : "s"} failed to send in the last 24 hours` });
  if (h.sent_recently && !h.webhook_recently) alerts.push({ kind: "webhook", level: "warn", text: `No delivery or reply news from AgentMail for 3 days${h.last_webhook ? ` (last on ${String(iso(h.last_webhook)).slice(0, 10)})` : ""}, though emails went out. Check the webhook in Settings` });
  if (plan.postal_address_missing) alerts.push({ kind: "postal_address", level: "warn", text: "Emails to a country that needs a postal address are held back: add your address in Settings" });

  return {
    day: forDay, time_zone: zone.tz as string,
    replies: { waiting: rep.n as number, items: replyRows.map((r) => ({ id: r.id, lead_id: r.lead_id, campaign_id: r.campaign_id, business: r.business ?? null, from: r.from_address, subject: r.subject, received_at: iso(r.received_at) })) },
    forms,
    followups: { email_due: fc.email_due, social_due: fc.social_due.total, overdue: fc.overdue },
    tiles: {
      replies_to_answer: rep.n as number,
      // Every Ready email that could go today (plan_send's `eligible`, since migration 0025), not only the ones that fit the daily room.
      emails_ready: typeof plan.eligible === "number" ? plan.eligible : ready.length,
      emails_waiting_check: total("not_ready"),
      emails_today: ready.length, daily_limit: typeof plan.limit === "number" ? plan.limit : undefined, // UAT 2: what the plan lets go today
      email_followups_due: fc.email_due,
      email_followups_late: fc.email_late,
      social_due,
    },
    plan: {
      day: plan.day, working_day: plan.working_day, reason: plan.reason ?? null, limit: plan.limit, sent_today: plan.sent_today, room: plan.room, postal_address_missing: !!plan.postal_address_missing,
      ready, ready_count: ready.length,
      not_ready: group("not_ready").map(draftShape), not_ready_count: total("not_ready"),
      blocked: group("blocked").map(draftShape), blocked_count: total("blocked"),
    },
    social: { by_channel, ready: socialReady.map((r) => ({ record_id: r.record_id, campaign_id: r.campaign_id, lead_id: r.lead_id, channel: r.channel, step_key: r.step_key, label: r.label, body: r.body, url: r.url, business: r.business, campaign_name: r.campaign_name })) },
    approvals, alerts,
  };
}

// The Outreach page's eight tiles. One statement, no writes. Leads: in campaigns that are not archived, test leads and merged
// duplicates left out. Emails: only mail that went out (sent, delivered, opened, replied, bounced), never a draft, a Ready, a
// queued or a failed one; same campaign and test-lead rules. Replies: real people only (not auto-replies, bounce notices or tests).
async function stats(q: Q) {
  const [r] = await q`select
      (select count(*)::int from leads l join campaigns c on c.id = l.campaign_id
        where l.merged_into is null and not l.is_test and c.archived_at is null) as leads_found,
      (select count(*)::int from leads l join campaigns c on c.id = l.campaign_id
        where l.merged_into is null and not l.is_test and c.archived_at is null and nullif(trim(coalesce(l.email, '')), '') is not null) as leads_with_email,
      s.step1, s.step2, s.step3, s.step4, s.sent_total, s.bounced,
      (select count(*)::int from replies r
        left join campaigns c on c.id = r.campaign_id
        left join leads l on l.id = r.lead_id
        where r.kind = 'person' and not r.is_test and (c.id is null or c.archived_at is null) and not coalesce(l.is_test, false)) as replies_received
    from (
      select count(*) filter (where e.step = 1)::int as step1, count(*) filter (where e.step = 2)::int as step2,
             count(*) filter (where e.step = 3)::int as step3, count(*) filter (where e.step = 4)::int as step4,
             count(*)::int as sent_total, count(*) filter (where e.status = 'bounced')::int as bounced
      from emails e join leads l on l.id = e.lead_id join campaigns c on c.id = e.campaign_id
      where e.status in ('sent', 'delivered', 'opened', 'replied', 'bounced') and not e.is_duplicate and not l.is_test and c.archived_at is null
    ) s`;
  return {
    leads_found: r.leads_found as number, leads_with_email: r.leads_with_email as number,
    sent_by_step: { "1": r.step1 as number, "2": r.step2 as number, "3": r.step3 as number, "4": r.step4 as number },
    sent_total: r.sent_total as number, bounced: r.bounced as number, replies_received: r.replies_received as number,
  };
}
