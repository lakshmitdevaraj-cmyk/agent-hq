// P3 run H: screen logic for Today, the Outreach list and the campaign tabs. No imports, so `node --test` can load it.

export type MenuCounts = { followups_due: number; replies_waiting: number; approvals_pending: number };

/** The number shown beside a menu item, or null when there is nothing to show (zero, or the counts have not arrived). */
export function badgeFor(path: string, c: MenuCounts | null): number | null {
  if (!c) return null;
  const n = path === "/followups" ? c.followups_due : path === "/inbox" ? c.replies_waiting : path === "/" ? c.approvals_pending : 0;
  return n > 0 ? n : null;
}

/** The address of the approve page for one request. The page itself is unchanged; only a safe id is ever put in the address. */
export function approvalPath(id: string): string | null {
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? `/approve/${id}` : null;
}

export const OUTREACH_FILTERS = [
  { id: "", label: "All" },
  { id: "active", label: "Active" },
  { id: "has_replies", label: "Has replies" },
  { id: "followups_due", label: "Follow-ups due" },
  { id: "archived", label: "Archived" },
] as const;
export const OUTREACH_SORTS = [
  { id: "newest", label: "Newest" },
  { id: "name", label: "Name" },
  { id: "replies", label: "Most replies" },
] as const;

/** What outreach.campaign.list is asked: only what is set, and only values the server accepts. */
export function outreachParams(s: { q: string; filter: string; sort: string }): Record<string, string> {
  const out: Record<string, string> = {};
  const q = s.q.trim();
  if (q) out.q = q;
  if (OUTREACH_FILTERS.some((f) => f.id && f.id === s.filter)) out.filter = s.filter;
  out.sort = OUTREACH_SORTS.some((o) => o.id === s.sort) ? s.sort : "newest";
  return out;
}

/** Search inside a tab (the campaign is already loaded): every word must appear in one of the picked fields, any case. */
export function searchRows<T>(rows: T[], q: string, pick: (r: T) => Array<string | number | null | undefined>): T[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((r) => {
    const hay = pick(r).filter((v) => v !== null && v !== undefined).join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

type Plan = { ready: unknown[]; ready_count: number; not_ready: unknown[]; not_ready_count: number; blocked: unknown[]; blocked_count: number };
/** The three groups of today's plan. Colours follow the app's rule: green ready, amber needs a look, red blocked. */
export function planGroups(p: Plan) {
  return [
    { id: "ready" as const, label: "Ready to send", tone: "ok" as const, count: p.ready_count, more: Math.max(0, p.ready_count - p.ready.length), items: p.ready },
    { id: "not_ready" as const, label: "Due, not marked ready", tone: "warn" as const, count: p.not_ready_count, more: Math.max(0, p.not_ready_count - p.not_ready.length), items: p.not_ready },
    { id: "blocked" as const, label: "Blocked", tone: "bad" as const, count: p.blocked_count, more: Math.max(0, p.blocked_count - p.blocked.length), items: p.blocked },
  ];
}

type Today = {
  replies: { waiting: number };
  forms?: unknown[];
  followups: { email_due: number; social_due: number; overdue: number };
  plan: { ready_count: number; not_ready_count: number; blocked_count: number };
  social: { by_channel: Record<string, { drafts: number; ready: number }> };
  approvals: unknown[];
  alerts: unknown[];
};
/** True when nothing at all is waiting (so the screen can say so instead of showing empty boxes). */
export function isQuiet(t: Today): boolean {
  return t.replies.waiting === 0 && !t.forms?.length && t.followups.email_due === 0 && t.followups.social_due === 0 && t.followups.overdue === 0
    && t.plan.ready_count === 0 && t.plan.not_ready_count === 0 && t.plan.blocked_count === 0
    && Object.values(t.social.by_channel).every((c) => c.drafts === 0) && t.approvals.length === 0 && t.alerts.length === 0;
}

// ── Run H fixes: tile names and small lines ─────────────────────────────────
// Every tile's name says what is counted and whether it is leads or emails. Short, with numbers ("Email 1 sent").

export type TodayTilesIn = {
  replies_to_answer: number; emails_ready: number; emails_waiting_check: number; emails_today?: number; daily_limit?: number;
  email_followups_due: number; email_followups_late: number;
  social_due: { total: number; facebook: number; instagram: number; linkedin: number };
};
export type Tile = { name: string; value: number; small: string | null; to?: string; text?: string };

/** The four Today tiles. "Late" shows only when something is late; LinkedIn shows only when it has some. */
export function todayTiles(k: TodayTilesIn): Tile[] {
  const s = k.social_due;
  return [
    { name: "Replies to answer", value: k.replies_to_answer, small: null, to: "/inbox" },
    // UAT 2: more are Ready than may go today: say both numbers ("30 of 74"), so the tile and the plan agree.
    k.emails_today !== undefined && k.emails_today < k.emails_ready
      ? { name: "Emails ready to send", value: k.emails_ready, text: `${k.emails_today} of ${k.emails_ready}`, small: `daily limit ${k.daily_limit ?? k.emails_today} · ${k.emails_waiting_check} waiting for your check` }
      : { name: "Emails ready to send", value: k.emails_ready, small: `${k.emails_waiting_check} waiting for your check` },
    { name: "Email follow-ups due", value: k.email_followups_due, small: k.email_followups_late > 0 ? `${k.email_followups_late} late` : null, to: "/followups" },
    { name: "Social messages due", value: s.total, small: `${s.facebook} Facebook · ${s.instagram} Instagram${s.linkedin > 0 ? ` · ${s.linkedin} LinkedIn` : ""}`, to: "/followups" },
  ];
}

/** Bounced as a share of everything sent, to one decimal; nothing sent gives 0. */
export function bouncePercent(bounced: number, sent: number): number {
  return sent > 0 ? Math.round((bounced / sent) * 1000) / 10 : 0;
}

export type OutreachStatsIn = {
  leads_found: number; leads_with_email: number; sent_by_step: Record<string, number>; sent_total: number; bounced: number; replies_received: number;
};
/** The eight Outreach tiles, in reading order (two rows of four). */
export function outreachTiles(s: OutreachStatsIn): Tile[] {
  const step = (n: number) => s.sent_by_step[String(n)] ?? 0;
  return [
    { name: "Leads found", value: s.leads_found, small: null },
    { name: "Leads with email", value: s.leads_with_email, small: null },
    { name: "Email 1 sent", value: step(1), small: null },
    { name: "Email 2 sent", value: step(2), small: null },
    { name: "Email 3 sent", value: step(3), small: null },
    { name: "Email 4 sent", value: step(4), small: null },
    { name: "Emails bounced", value: s.bounced, small: `${bouncePercent(s.bounced, s.sent_total)}% of sent` },
    { name: "Replies received", value: s.replies_received, small: null },
  ];
}

/** The banner text when a key is missing, naming exactly which; null when none is. */
export function missingKeyText(missing: string[]): string | null {
  if (missing.length === 0) return null;
  const list = missing.length === 1 ? missing[0] : `${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]}`;
  return `The ${list} ${missing.length === 1 ? "key is" : "keys are"} missing. Add ${missing.length === 1 ? "it" : "them"} in Settings.`;
}
