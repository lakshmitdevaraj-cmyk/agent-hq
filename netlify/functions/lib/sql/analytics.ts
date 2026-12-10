// P2 chunk 11: analytics on Postgres (outreach.analytics.summary; used when DATA_BACKEND=sql, the Blobs code in command.ts
// stays the default until P5). Same answer as today ({totals, campaigns: newest 50}) from grouped queries (F4: no query
// per campaign). Counting rules are the old deriveCampaign rules, as in lib/sql/campaigns.ts:
//   sent = not drafted; delivered = delivered/clicked/replied; clicked = clicked or click_count > 0; replied = replied
//   unless every reply to it is a test; bounced = bounced/complained/failed.
// Leads: live leads (merged_into is null), else the count stored in the campaign's leads job (old withLeadCount rule).
// Totals add up ALL campaigns, the list shows the newest 50. Intended differences are listed in
// scripts/db/test/chunk11-equiv.test.mjs.
import { CampaignError } from "./campaigns.ts";
import type { Q } from "./leads.ts";
import { leadStatusSql } from "./replywaiting.ts";
import { groupNicheArea } from "../nicheArea.ts";
import { bounceReason, REASON_LABEL, REASON_ORDER, type ReasonKey } from "../bounce.ts";

type Row = Record<string, unknown>;
export const ANALYTICS_ACTIONS = ["outreach.analytics.summary", "outreach.analytics.overview"];

const iso = (v: unknown): string | null => (typeof v === "string" ? new Date(v).toISOString() : v instanceof Date ? v.toISOString() : null);

export async function analyticsSummary(q: Q): Promise<Row> {
  const rows = (await q`
    with em as (
      select e.campaign_id,
        count(*) filter (where coalesce(e.status, '') not in ('', 'drafted'))::int as sent,
        count(*) filter (where e.status in ('delivered', 'clicked', 'replied'))::int as delivered,
        count(*) filter (where e.status = 'clicked' or coalesce(e.click_count, 0) > 0)::int as clicked,
        -- P4 part G: one definition of "replied" everywhere (the Replies tile, the step table, this column): an email marked replied counts when a
        -- person answered it, or it has no reply row at all (an old import). Tests, system messages and bounce reports do not make it replied.
        count(*) filter (where e.status = 'replied' and (
          not exists (select 1 from replies x where x.original_email_id = e.id)
          or exists (select 1 from replies x where x.original_email_id = e.id and x.kind = 'person' and not x.is_test)
        ))::int as replied,
        count(*) filter (where e.status in ('bounced', 'complained', 'failed'))::int as bounced
      from emails e left join leads tl on tl.id = e.lead_id where not coalesce(tl.is_test, false) and not e.is_duplicate group by e.campaign_id -- UAT 3: no test leads, as Outreach
    ),
    ld as (select campaign_id, count(*)::int as n from leads where merged_into is null and not is_test group by campaign_id)
    select c.id, c.name, c.created_at,
      case when coalesce(ld.n, 0) > 0 then ld.n
           when lj.data->>'leads_imported' ~ '^[0-9]+$' then (lj.data->>'leads_imported')::int
           else 0 end as leads_imported,
      coalesce(em.sent, 0) as sent, coalesce(em.delivered, 0) as delivered, coalesce(em.bounced, 0) as bounced,
      coalesce(em.clicked, 0) as clicked, coalesce(em.replied, 0) as replied
    from campaigns c
    left join em on em.campaign_id = c.id
    left join ld on ld.campaign_id = c.id
    left join campaign_jobs lj on lj.campaign_id = c.id and lj.kind = 'leads'
    order by c.created_at desc nulls last, c.id`) as unknown as Row[];
  const totals = { campaigns: rows.length, leads: 0, sent: 0, delivered: 0, bounced: 0, clicked: 0, replied: 0 };
  for (const r of rows) {
    totals.leads += r.leads_imported as number;
    totals.sent += r.sent as number;
    totals.delivered += r.delivered as number;
    totals.bounced += r.bounced as number;
    totals.clicked += r.clicked as number;
    totals.replied += r.replied as number;
  }
  const campaigns = rows.slice(0, 50).map((r) => ({
    id: r.id, name: r.name, created_at: iso(r.created_at), leads_imported: r.leads_imported,
    emails_sent: r.sent, emails_delivered: r.delivered, emails_bounced: r.bounced, emails_clicked: r.clicked, emails_replied: r.replied,
  }));
  return { totals, campaigns };
}

// ── Run J: the Analytics screen (S7) ───────────────────────────────────────
// `outreach.analytics.overview`: ONE grouped statement for every section (totals, by email step, by channel, by niche, by area, by week,
// replies split by reply status, bounce codes), then the old per-campaign list. Rules:
//   - sent = emails not drafted; delivered = delivered / clicked / replied; bounced = status "bounced" only (a failed send is not a bounce,
//     26 Nov rule; complaints are not bounces either). Replies are persons' replies (not tests, not system messages, not bounce reports),
//     counted per reply, so the reply split adds up to the Replies number. Bounces split by the plain reason (lib/bounce.ts) and add up
//     to the Bounced number; bounces with no recorded reason say "Reason not recorded".
//   - By step: an email counts as answered by the old rule (status "replied", unless every reply to it is a test).
//   - Social: sent = social messages with a sent date; "replied" = leads marked replied by hand that had a message sent on that channel
//     (the app records no inbound social replies).
//   - Niche is the trade and area the place, worked out from the campaign name and its stored search sentence (lib/nicheArea.ts; "Other" when unknown). Weeks start on Monday (UTC); the last 12 are listed, oldest first.
//   - Clicks: every tracked click (cold emails carry no links, so these are the links she puts in replies).

const rate = (n: number, d: number): number | null => (d > 0 ? n / d : null);
const num = (v: unknown): number => Number(v ?? 0);

export async function analyticsOverview(q: Q): Promise<Row> {
  const [[r], summary] = await Promise.all([q`
    with e as (
      select e.id, e.campaign_id, e.lead_id, e.sent_at as sent_on, coalesce(e.step, 1) as step, e.status, e.sent_at, e.bounce_type, e.bounce_sub_type, e.bounce_code,
        -- F3: answered by a person, the same rule as the Replies tile (rep): an email marked replied counts when it has a person's reply, or no reply row at all
        -- (an old import); one whose only replies are tests, system messages or a bounce report does not.
        (e.status = 'replied' and (
          not exists (select 1 from replies x where x.original_email_id = e.id)
          or exists (select 1 from replies x where x.original_email_id = e.id and x.kind = 'person' and not x.is_test))) as answered
      from emails e left join leads tl on tl.id = e.lead_id left join campaigns tc on tc.id = e.campaign_id
      -- UAT 3: the same rules as the Outreach tiles: no test leads, no duplicates, no archived campaigns.
      where coalesce(e.status, '') not in ('', 'drafted') and not coalesce(tl.is_test, false) and not e.is_duplicate and tc.id is not null and tc.archived_at is null
    ),
    -- P4 part G: one row per ANSWERED email (the step table's rule), so the tile, the split, the campaign column and the weeks agree with it.
    -- r mimics a reply row for leadStatusSql: opt_out is true when any reply to the email was an opt-out; the time is the first person reply, else the send time.
    rep as (
      select r.campaign_id, r.received_at, ${leadStatusSql(q)} as st
      from (
        select e.campaign_id, e.lead_id,
               coalesce(min(x.received_at) filter (where x.kind = 'person' and not x.is_test), e.sent_on) as received_at,
               coalesce(bool_or(x.opt_out) filter (where x.kind = 'person' and not x.is_test), false) as opt_out
        from e left join replies x on x.original_email_id = e.id
        where e.answered group by e.id, e.campaign_id, e.lead_id, e.sent_on
      ) r left join leads l on l.id = r.lead_id
    ),
    e_by as (select campaign_id, count(*)::int as sent, count(*) filter (where status = 'bounced')::int as bounced from e group by campaign_id),
    rep_by as (select campaign_id, count(*)::int as replied from rep group by campaign_id),
    ld_by as (select campaign_id, count(*)::int as leads from leads where merged_into is null and not is_test group by campaign_id),
    camp as (
      select c.name, c.niche, c.area,
             coalesce(ld_by.leads, 0) as leads, coalesce(e_by.sent, 0) as sent, coalesce(rep_by.replied, 0) as replied, coalesce(e_by.bounced, 0) as bounced
      from campaigns c left join e_by on e_by.campaign_id = c.id left join rep_by on rep_by.campaign_id = c.id left join ld_by on ld_by.campaign_id = c.id
    ),
    wk as (select (date_trunc('week', sent_at at time zone 'UTC'))::date as w, count(*)::int as sent, count(*) filter (where status = 'bounced')::int as bounced
           from e where sent_at >= date_trunc('week', now()) - interval '11 weeks' group by 1),
    wr as (select (date_trunc('week', received_at at time zone 'UTC'))::date as w, count(*)::int as replies
           from rep where received_at >= date_trunc('week', now()) - interval '11 weeks' group by 1)
    select
      (select count(*)::int from campaigns) as campaigns,
      (select count(*)::int from leads l2 join campaigns c2 on c2.id = l2.campaign_id where l2.merged_into is null and not l2.is_test and c2.archived_at is null) as leads,
      (select count(*)::int from e) as sent,
      (select count(*)::int from e where status in ('delivered', 'clicked', 'replied')) as delivered,
      (select count(*)::int from e where status = 'bounced') as bounced,
      (select count(*)::int from rep) as replies,
      (select count(*)::int from clicks) as clicks,
      (select coalesce(json_agg(x order by x.step), '[]') from (select step, count(*)::int as sent, count(*) filter (where answered)::int as replied from e group by step) x) as by_step,
      (select coalesce(json_agg(x), '[]') from (select channel, count(*)::int as sent from social_messages where sent_at is not null and not is_duplicate group by channel) x) as social_sent,
      (select coalesce(json_agg(x), '[]') from (select m.channel, count(distinct m.lead_id)::int as replied from social_messages m
         join follow_up_state f on f.lead_id = m.lead_id and f.channel = 'all' and f.replied_by_hand is not null
         where m.sent_at is not null and not m.is_duplicate group by m.channel) x) as social_replied,
      (select coalesce(json_agg(camp), '[]') from camp) as by_campaign,
      (select coalesce(json_agg(x order by x.week_start), '[]') from (select coalesce(wk.w, wr.w)::text as week_start, coalesce(wk.sent, 0) as sent, coalesce(wr.replies, 0) as replies, coalesce(wk.bounced, 0) as bounced
         from wk full join wr on wr.w = wk.w) x) as by_week,
      (select coalesce(json_object_agg(st, n), '{}') from (select st, count(*)::int as n from rep group by st) x) as reply_status,
      (select coalesce(json_agg(x), '[]') from (select bounce_type, bounce_sub_type, bounce_code, count(*)::int as n from e where status = 'bounced' group by 1, 2, 3) x) as bounce_codes`,
    analyticsSummary(q)]);

  const social = (rows: unknown, field: "sent" | "replied") => new Map((rows as Row[]).map((x) => [String(x.channel), num(x[field])]));
  const sSent = social(r.social_sent, "sent"), sRep = social(r.social_replied, "replied");
  const stepRows = (r.by_step as Row[]).map((x) => ({ step: num(x.step), sent: num(x.sent), replied: num(x.replied), rate: rate(num(x.replied), num(x.sent)) }));
  const emailSent = stepRows.reduce((n, x) => n + x.sent, 0), emailReplied = stepRows.reduce((n, x) => n + x.replied, 0);
  const by_channel = [
    { channel: "email", sent: emailSent, replied: emailReplied },
    ...(["facebook", "instagram", "linkedin"] as const).map((c) => ({ channel: c, sent: sSent.get(c) ?? 0, replied: sRep.get(c) ?? 0 })),
  ];
  const { by_niche, by_area } = groupNicheArea((r.by_campaign as Row[]).map((x) => ({ name: x.name, niche: x.niche, area: x.area, leads: num(x.leads), sent: num(x.sent), replied: num(x.replied), bounced: num(x.bounced) })));
  const status = (r.reply_status ?? {}) as Record<string, number>;
  const replies_split = { interested: num(status.interested), not_now: num(status.not_now), do_not_contact: num(status.do_not_contact), replied: num(status.not_sorted) };
  const byReason = new Map<ReasonKey, number>();
  for (const b of r.bounce_codes as Row[]) {
    const why = bounceReason({ type: b.bounce_type as string | null, sub_type: b.bounce_sub_type as string | null, code: b.bounce_code as string | null });
    byReason.set(why.key, (byReason.get(why.key) ?? 0) + num(b.n));
  }
  const bounce_split = REASON_ORDER.filter((k) => byReason.has(k)).map((key) => ({ key, label: REASON_LABEL[key], count: byReason.get(key) as number }));
  const t = { campaigns: num(r.campaigns), leads: num(r.leads), sent: num(r.sent), delivered: num(r.delivered), bounced: num(r.bounced), clicks: num(r.clicks), replies: num(r.replies) };
  return {
    totals: t,
    rates: { delivery: rate(t.delivered, t.sent), reply: rate(t.replies, t.sent), bounce: rate(t.bounced, t.sent), click: rate(t.clicks, t.sent) },
    by_step: stepRows, by_channel, by_niche, by_area, by_week: r.by_week,
    replies_split, bounce_split, clicks_in_replies: t.clicks, calls_booked: null, // "Calls booked / sent to CRM": after P6
    campaigns: (summary as { campaigns: Row[] }).campaigns,
  };
}

export async function runAnalyticsAction(q: Q, action: string, _p: Record<string, unknown> = {}): Promise<unknown> {
  if (action === "outreach.analytics.summary") return analyticsSummary(q);
  if (action === "outreach.analytics.overview") return analyticsOverview(q);
  throw new CampaignError(400, `unknown analytics action ${action}`);
}
