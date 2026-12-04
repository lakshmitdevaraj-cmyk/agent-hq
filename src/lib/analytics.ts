// P3 run J: the Analytics page's plain helpers (no React, no network). The page is src/pages/Analytics.tsx.

/** A rate as a percent: a dash with nothing to divide by; one decimal under 10%, whole numbers above. */
export function pct(num: number | null | undefined, denom: number | null | undefined): string {
  if (num === null || num === undefined || !denom) return "—";
  const p = (num / denom) * 100;
  return `${p < 10 && p > 0 ? Math.round(p * 10) / 10 : Math.round(p)}%`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-11-09" gives "9 Nov"; anything else gives "". */
export function weekLabel(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(ymd ?? ""));
  return m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}` : "";
}

export type RepliesSplit = { interested: number; not_now: number; do_not_contact: number; replied: number };
export const SPLIT_LABEL: Array<[keyof RepliesSplit, string]> = [["interested", "Interested"], ["not_now", "Not now"], ["do_not_contact", "Do not contact"], ["replied", "Replied (not sorted yet)"]];
/** The four reply-status rows with their share of all replies. */
export function splitRows(s: RepliesSplit): Array<{ key: keyof RepliesSplit; label: string; count: number; share: string }> {
  const total = SPLIT_LABEL.reduce((n, [k]) => n + (s[k] ?? 0), 0);
  return SPLIT_LABEL.map(([key, label]) => ({ key, label, count: s[key] ?? 0, share: pct(s[key] ?? 0, total) }));
}

export type Overview = {
  totals: { campaigns: number; leads: number; sent: number; delivered: number; bounced: number; clicks: number; replies: number };
  rates: { delivery: number | null; reply: number | null; bounce: number | null; click: number | null };
  by_step: Array<{ step: number; sent: number; replied: number; rate: number | null }>;
  by_channel: Array<{ channel: "email" | "facebook" | "instagram" | "linkedin"; sent: number; replied: number }>;
  by_niche: Array<{ name: string; leads: number; sent: number; replied: number; bounced: number; rate: number | null }>;
  by_area: Array<{ name: string; leads: number; sent: number; replied: number; bounced: number; rate: number | null }>;
  by_week: Array<{ week_start: string; sent: number; replies: number; bounced: number }>;
  replies_split: RepliesSplit;
  bounce_split: Array<{ key: string; label: string; count: number }>;
  clicks_in_replies: number;
  calls_booked: null;
  campaigns: Array<{ id: string; name: string; created_at: string | null; leads_imported: number; emails_sent: number; emails_delivered: number; emails_bounced: number; emails_clicked: number; emails_replied: number }>;
};
