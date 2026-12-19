// P3 run I: the Lead tracker's plain helpers (no React, no imports), so `node --test` can load them.
// The filters a person sets, what is sent to the database (outreach.tracker.list), the range text, what is remembered
// between visits, the status colours and the export. The database does the filtering, sorting and paging.

export type StatusValue = "all_good" | "not_emailed" | "emailed_no_reply" | "all_4_no_reply" | "finished" | "interested" | "not_now" | "replied" | "bounced" | "do_not_contact" | "no_email" | "not_a_fit";
export type SocialValue = "all" | "sent" | "page_not_messaged" | "none";
export type HasValue = "linkedin" | "facebook" | "instagram" | "whatsapp" | "contact_form" | "email" | "phone";
export type SortValue = "gap" | "name" | "newest" | "campaign";

export const STATUS_OPTIONS: Array<{ value: StatusValue; label: string }> = [
  { value: "all_good", label: "All good leads" },
  { value: "not_emailed", label: "Not emailed yet" },
  { value: "emailed_no_reply", label: "Emailed, no reply" },
  { value: "all_4_no_reply", label: "All 4 emails sent, no reply" },
  { value: "finished", label: "Finished: no reply" },
  { value: "interested", label: "Interested" },
  { value: "not_now", label: "Not now" },
  { value: "replied", label: "Replied" },
  { value: "bounced", label: "Bounced" },
  { value: "do_not_contact", label: "Do not contact" },
  { value: "no_email", label: "No email address" },
  { value: "not_a_fit", label: "Not a fit" },
];
export const SOCIAL_OPTIONS: Array<{ value: SocialValue; label: string }> = [
  { value: "all", label: "All" },
  { value: "sent", label: "Message sent" },
  { value: "page_not_messaged", label: "Has a page, not messaged yet" },
  { value: "none", label: "No social page" },
];
export const HAS_OPTIONS: Array<{ value: HasValue; label: string }> = [
  { value: "linkedin", label: "LinkedIn" }, { value: "facebook", label: "Facebook" }, { value: "instagram", label: "Instagram" },
  { value: "whatsapp", label: "WhatsApp" }, { value: "contact_form", label: "Contact form" }, { value: "email", label: "Email" }, { value: "phone", label: "Phone" },
];
export const LAST_CONTACT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 3, label: "More than 3 days ago" }, { value: 7, label: "More than 7 days ago" },
  { value: 14, label: "More than 14 days ago" }, { value: 30, label: "More than 30 days ago" },
];
export type FacebookValue = "any" | "unchecked" | "real" | "gone" | "not_fit";
export const FACEBOOK_OPTIONS: Array<{ value: FacebookValue; label: string }> = [
  { value: "any", label: "Any" }, { value: "unchecked", label: "Has a page, not checked yet" }, { value: "real", label: "Real page" },
  { value: "gone", label: "Page gone" }, { value: "not_fit", label: "Not a fit" },
];
export const PAGE_SIZES = [25, 50, 100] as const;

export type TrackerFilters = {
  q: string; status: StatusValue; social: SocialValue; campaign_id: string; has: HasValue[]; niche: string;
  high_gap: boolean; last_contact_days: number | null; facebook: FacebookValue; lead_gen: boolean; show_test: boolean; site_unchecked: boolean;
  sort: SortValue; dir: "asc" | "desc"; limit: number; page: number;
};

export const DEFAULT_FILTERS: TrackerFilters = {
  q: "", status: "all_good", social: "all", campaign_id: "", has: [], niche: "", high_gap: false, last_contact_days: null,
  facebook: "any", lead_gen: false, show_test: false, site_unchecked: false, sort: "gap", dir: "desc", limit: 50, page: 1,
};

/** The row the table shows (outreach.tracker.list). */
export type TrackerRow = {
  id: string; campaign_id: string | null; campaign_name: string | null; name: string | null; owner_name: string | null;
  email: string | null; phone: string | null; website: string | null; gap_score: number | null;
  /** A website with no saved website check, or a failed one. */ site_unchecked?: boolean; is_test: boolean; created_at: string | null;
  status: string; status_label: string; email_step: number | null;
  bounce?: { at: string | null; step: number | null; key: string; label: string; code: string | null; real_address: boolean } | null;
  social_state: "sent" | "page_not_messaged" | "none"; social_label: string; social_channels: string[];
  links: Partial<Record<"facebook" | "instagram" | "linkedin" | "whatsapp" | "contact_form" | "website", string>>;
  reply_status: "interested" | "not_now" | "do_not_contact" | "replied" | null; check_back_on: string | null; last_contact_at: string | null;
  stop_line?: string | null; stop_channel?: string | null; stop_note?: string | null; stop_date?: string | null;
};
export type TrackerPage = { rows: TrackerRow[]; total: number; offset: number; limit: number; facets?: { campaigns: Array<{ id: string; name: string }>; niches: string[] } };

/** What outreach.tracker.list is asked: empty filters are left out. */
export function toRequest(f: TrackerFilters): Record<string, unknown> {
  const r: Record<string, unknown> = { status: f.status, social: f.social };
  const q = f.q.trim();
  if (q) r.q = q;
  if (f.campaign_id) r.campaign_id = f.campaign_id;
  if (f.has.length) r.has = f.has;
  if (f.niche) r.niche = f.niche;
  if (f.high_gap) r.high_gap = true;
  if (f.site_unchecked) r.site_unchecked = true;
  if (f.last_contact_days) r.last_contact_days = f.last_contact_days;
  if (f.facebook !== "any") r.facebook = f.facebook;
  if (f.lead_gen) r.lead_gen = true;
  if (f.show_test) r.show_test = true;
  r.sort = f.sort; r.dir = f.dir; r.limit = f.limit; r.offset = (Math.max(1, f.page) - 1) * f.limit;
  return r;
}

/** The Gap column: "not checked" rather than a number the website never took part in. */
export const gapText = (r: { site_unchecked?: boolean; gap_score: number | null }): string => (r.site_unchecked ? "not checked" : String(r.gap_score ?? ""));

/** "Showing 51–100 of 637". `offset` is where the page starts, `count` how many rows it has. */
export function rangeText(offset: number, count: number, total: number): string {
  return count === 0 || total === 0 ? "No leads match" : `Showing ${offset + 1}–${offset + count} of ${total}`;
}
export const pageCount = (total: number, limit: number): number => Math.max(1, Math.ceil(total / limit));

/** Page numbers to show: first, last, and the pages around the current one, with "…" for a gap. */
export function pageWindow(page: number, pages: number): Array<number | "…"> {
  const keep = new Set([1, pages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= pages));
  if (page <= 2) { keep.add(2); keep.add(3); }
  if (page >= pages - 1) { keep.add(pages - 1); keep.add(pages - 2); }
  const sorted = [...keep].filter((p) => p >= 1 && p <= pages).sort((a, b) => a - b);
  const out: Array<number | "…"> = [];
  sorted.forEach((p, i) => { if (i > 0 && p - sorted[i - 1] > 1) out.push("…"); out.push(p); });
  return out;
}

/** How many of the More filters are on (the number on the button). The top row's filters are not counted. */
export const moreCount = (f: TrackerFilters): number =>
  (f.has.length ? 1 : 0) + (f.niche ? 1 : 0) + (f.high_gap ? 1 : 0) + (f.last_contact_days ? 1 : 0) + (f.facebook !== "any" ? 1 : 0) + (f.lead_gen ? 1 : 0) + (f.show_test ? 1 : 0) + (f.site_unchecked ? 1 : 0);

/** A change to any filter, sort or page size goes back to page 1; a change of page alone does not. */
export function withFilter(f: TrackerFilters, change: Partial<TrackerFilters>): TrackerFilters {
  const next = { ...f, ...change };
  return "page" in change ? next : { ...next, page: 1 };
}

// ── Remembered between visits ──────────────────────────────────────────────
const KEY = "alcance:leads:filters";
type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void } | null | undefined;
const oneOf = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);

export function saveFilters(store: Store, f: TrackerFilters): void {
  try { store?.setItem(KEY, JSON.stringify(f)); } catch { /* private mode: nothing is remembered */ }
}
export function loadFilters(store: Store): TrackerFilters {
  const d = DEFAULT_FILTERS;
  let v: Record<string, unknown>;
  try { const raw = store?.getItem(KEY); if (!raw) return { ...d }; v = JSON.parse(raw); } catch { return { ...d }; }
  if (!v || typeof v !== "object") return { ...d };
  return {
    q: typeof v.q === "string" ? v.q.slice(0, 200) : d.q,
    status: oneOf(v.status, STATUS_OPTIONS.map((o) => o.value), d.status),
    social: oneOf(v.social, SOCIAL_OPTIONS.map((o) => o.value), d.social),
    campaign_id: typeof v.campaign_id === "string" ? v.campaign_id : d.campaign_id,
    has: Array.isArray(v.has) ? (v.has.filter((h) => HAS_OPTIONS.some((o) => o.value === h)) as HasValue[]) : [],
    niche: typeof v.niche === "string" ? v.niche : d.niche,
    high_gap: v.high_gap === true, facebook: oneOf(v.facebook, FACEBOOK_OPTIONS.map((o) => o.value), d.facebook), lead_gen: v.lead_gen === true, show_test: v.show_test === true, site_unchecked: v.site_unchecked === true,
    last_contact_days: LAST_CONTACT_OPTIONS.some((o) => o.value === v.last_contact_days) ? (v.last_contact_days as number) : null,
    sort: oneOf(v.sort, ["gap", "name", "newest", "campaign"] as const, d.sort),
    dir: v.dir === "asc" ? "asc" : "desc",
    limit: PAGE_SIZES.includes(v.limit as 25 | 50 | 100) ? (v.limit as number) : d.limit,
    page: Number.isInteger(v.page) && (v.page as number) >= 1 ? (v.page as number) : 1,
  };
}

// ── Colours: green good news, amber needs a look, red blocked, blue sent ───
export type Tone = "ok" | "warn" | "bad" | "info" | "muted";
export function statusTone(status: string): Tone {
  if (status === "interested" || status === "replied") return "ok";
  if (status === "not_now" || status === "no_email") return "warn";
  if (status === "bounced" || status === "do_not_contact") return "bad";
  if (status.startsWith("emailed_")) return "info";
  return "muted";
}

// ── Export ─────────────────────────────────────────────────────────────────
export const csvName = (d: Date = new Date()): string => `leads-${d.toISOString().slice(0, 10)}.csv`;

const cell = (v: unknown): string => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@]/.test(s)) s = `'${s}`; // a spreadsheet must not run a formula typed into a business name
  return `"${s.replace(/"/g, '""')}"`;
};
export function trackerCsv(rows: Array<Pick<TrackerRow, "name" | "owner_name" | "campaign_name" | "status_label" | "social_label" | "email" | "phone" | "website" | "gap_score" | "links" | "check_back_on">>): string {
  const head = ["Business", "Owner", "Campaign", "Status", "Social", "Gap", "Email", "Phone", "Website", "Facebook", "Instagram", "LinkedIn", "WhatsApp", "Contact form", "Check back on"];
  const lines = [head.map(cell).join(",")];
  for (const r of rows) {
    lines.push([r.name, r.owner_name, r.campaign_name, r.status_label, r.social_label, r.gap_score, r.email, r.phone, r.website,
      r.links?.facebook, r.links?.instagram, r.links?.linkedin, r.links?.whatsapp, r.links?.contact_form, r.check_back_on].map(cell).join(","));
  }
  return "﻿" + lines.join("\r\n"); // BOM so Excel and Sheets read accents correctly
}

/** The default check-back date for "Not now": three months on, as YYYY-MM-DD (a short month stops at its last day). The server uses the same rule. */
export function checkBackDefault(from: Date = new Date()): string {
  const y = from.getUTCFullYear(), m = from.getUTCMonth() + 3, d = from.getUTCDate();
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
}
