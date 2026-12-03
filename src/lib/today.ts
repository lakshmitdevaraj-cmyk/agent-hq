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
  followups: { email_due: number; social_due: number; overdue: number };
  plan: { ready_count: number; not_ready_count: number; blocked_count: number };
  social: { by_channel: Record<string, { drafts: number; ready: number }> };
  approvals: unknown[];
  alerts: unknown[];
};
/** True when nothing at all is waiting (so the screen can say so instead of showing empty boxes). */
export function isQuiet(t: Today): boolean {
  return t.replies.waiting === 0 && t.followups.email_due === 0 && t.followups.social_due === 0 && t.followups.overdue === 0
    && t.plan.ready_count === 0 && t.plan.not_ready_count === 0 && t.plan.blocked_count === 0
    && Object.values(t.social.by_channel).every((c) => c.drafts === 0) && t.approvals.length === 0 && t.alerts.length === 0;
}
