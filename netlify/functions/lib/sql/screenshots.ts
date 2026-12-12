// P4 part C3 (F42): homepage screenshots in `lead_screenshots` (never in the lead record, never in a list).
// Save (at most 60 KB), say why there is none, and the daily cleanup that removes a picture 60 days after a lead is closed.
import type { Q } from "./leads.ts";

export const MAX_SHOT_BYTES = 61440; // 60 KB
export const CLEANUP_DAYS = 60;
/** Short codes for "why no picture"; the lead panel shows WHY_TEXT. */
export const WHY_CODES = ["site_did_not_load", "blocked", "no_website", "shot_failed", "too_big", "not_checked"] as const;
export type WhyCode = (typeof WHY_CODES)[number];
export const WHY_TEXT: Record<string, string> = {
  site_did_not_load: "The website did not load in the browser.",
  blocked: "The website blocked the browser check.",
  no_website: "This lead has no website.",
  shot_failed: "The browser opened the page but could not take the picture.",
  too_big: "The picture was too large to keep.",
  not_checked: "The browser check has not run for this lead yet.",
  closed_60_days: "Removed after 60 days",
};

/** Keeps the picture (base64 JPEG). Refuses anything over 60 KB (the reason is saved instead). Returns what was stored. */
export async function saveScreenshot(sql: Q, campaignId: string, leadId: string, base64: string): Promise<{ status: "ok" | "none"; bytes?: number; reason?: string }> {
  const jpeg = Buffer.from(base64, "base64");
  if (jpeg.length > MAX_SHOT_BYTES) { await saveNoScreenshot(sql, campaignId, leadId, "too_big"); return { status: "none", reason: "too_big" }; }
  await sql`insert into lead_screenshots (campaign_id, lead_id, jpeg, bytes, saved_at, status, reason, removed_at)
            values (${campaignId}, ${leadId}, ${jpeg}, ${jpeg.length}, now(), 'ok', null, null)
            on conflict (campaign_id, lead_id) do update set jpeg = excluded.jpeg, bytes = excluded.bytes, saved_at = excluded.saved_at, status = 'ok', reason = null, removed_at = null`;
  return { status: "ok", bytes: jpeg.length };
}

/** Records that the check ran and gave no picture, and why. A picture already stored is never replaced by "no picture". */
export async function saveNoScreenshot(sql: Q, campaignId: string, leadId: string, reason: WhyCode): Promise<void> {
  await sql`insert into lead_screenshots (campaign_id, lead_id, jpeg, bytes, saved_at, status, reason)
            values (${campaignId}, ${leadId}, null, null, now(), 'none', ${reason})
            on conflict (campaign_id, lead_id) do update set jpeg = null, bytes = null, saved_at = excluded.saved_at, status = 'none', reason = excluded.reason, removed_at = null
            where lead_screenshots.status <> 'ok'`;
}

/**
 * The daily cleanup. A picture is removed 60 days after (a) the lead was marked Do not contact, or (b) the last email or social
 * message was sent and nobody replied. Never for a lead who replied (Interested, Not now, any reply) or is still being contacted
 * (a next step is due). The row stays as status 'removed' so the panel can say so and offer "Take again".
 */
export async function cleanupScreenshots(sql: Q, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - CLEANUP_DAYS * 86_400_000);
  const rows = await sql`
    update lead_screenshots s set jpeg = null, bytes = null, status = 'removed', reason = 'closed_60_days', removed_at = ${now}
    from leads l
    where s.status = 'ok' and l.id = s.lead_id and (
      (l.stop_state = 'do_not_contact' and coalesce(l.do_not_contact_at, l.stopped_at) < ${cutoff})
      or (
        l.stop_state in ('none', 'bounced')
        and not exists (select 1 from replies r where r.lead_id = l.id and coalesce(r.kind, 'person') = 'person')
        and not exists (select 1 from follow_ups f where f.lead_id = l.id and f.stopped_reason is null)
        and (select max(t) from (
              select max(sent_at) t from emails where lead_id = l.id and status = 'sent'
              union all select max(sent_at) from social_messages where lead_id = l.id and status = 'sent') x) < ${cutoff}
      ))
    returning 1`;
  return rows.length;
}
