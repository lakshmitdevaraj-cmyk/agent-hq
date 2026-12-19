// P3 run K (Settings: History): plain helpers. No imports, so `node --test` loads this directly.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const TYPE_OPTIONS = [
  { value: "", label: "All" },
  { value: "outreach", label: "Outreach" },
  { value: "email", label: "Email" },
  { value: "research", label: "Research" },
  { value: "content", label: "Content" },
  { value: "decision", label: "Decision" },
  { value: "task", label: "Task" },
  { value: "error", label: "Error" },
  { value: "system", label: "System" },
];

export type Filters = { category: string; campaign_id: string; search: string; from: string; to: string; /** The connector's read calls too (off by default). */ show_drafts?: boolean; show_reads?: boolean };
export const EMPTY_FILTERS: Filters = { category: "", campaign_id: "", search: "", from: "", to: "" };

/** What activity.list is asked: only what is set. `before` is the oldest time already shown. */
export function historyRequest(f: Filters, before: string | null, limit: number): Record<string, unknown> {
  const out: Record<string, unknown> = { limit };
  if (f.category) out.category = f.category;
  if (f.campaign_id) out.campaign_id = f.campaign_id;
  if (f.search.trim()) out.search = f.search.trim();
  if (f.from) out.from = f.from;
  if (f.to) out.to = f.to;
  if (f.show_reads) out.show_reads = true;
  if (f.show_drafts) out.show_drafts = true;
  if (before) out.before = before;
  return out;
}

export const hasFilters = (f: Filters): boolean => Boolean(f.category || f.campaign_id || f.search.trim() || f.from || f.to);

export function emptyText(f: Filters): string {
  return hasFilters(f) ? "Nothing matches these filters." : "Nothing in the History yet.";
}

function shift(day: string, back: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
}

export type Preset = "7d" | "30d" | "all";
/** The From and To days for a preset, counting back from `today` ("YYYY-MM-DD"), both ends included. */
export function presetRange(preset: Preset, today: string): { from: string; to: string } {
  if (preset === "all") return { from: "", to: "" };
  return { from: shift(today, preset === "7d" ? 6 : 29), to: today };
}

/** The oldest created_at in the list (the paging cursor), or null. */
export function oldest(rows: Array<{ created_at: string }>): string | null {
  let out: string | null = null;
  for (const r of rows) if (out === null || r.created_at < out) out = r.created_at;
  return out;
}

export type LastCleanup = { at: string; removed: Record<string, number>; total: number } | null;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The quiet line above the list. */
export function cleanupLine(last: LastCleanup | undefined): string {
  if (!last) return "No cleanup has run yet. It runs once a day after the site is live.";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(last.at ?? ""));
  const when = m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : "";
  const head = when ? `Last cleanup: ${when}, ` : "Last cleanup: ";
  const r = last.removed ?? {};
  const parts: string[] = [];
  if (r.webhook_events > 0) parts.push(plural(r.webhook_events, "webhook event", "webhook events"));
  if (r.activity_webhook_received > 0) parts.push(plural(r.activity_webhook_received, "old webhook entry", "old webhook entries"));
  if (r.activity_system > 0) parts.push(plural(r.activity_system, "old system entry", "old system entries"));
  if (!parts.length) return `${head}nothing to remove`;
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
  return `${head}removed ${list}`;
}
