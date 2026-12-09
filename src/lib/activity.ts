// UAT 4: search and a type filter for the campaign Activity tab (on the rows already loaded).
export type ActivityLike = { category?: string | null; summary: string };

const LABELS: Record<string, string> = { content: "Writing", send: "Sending", sending: "Sending", research: "Research", system: "System", leads: "Leads", reply: "Replies", settings: "Settings" };
const ORDER = ["content", "send", "sending", "research", "leads", "reply", "settings", "system"];

export const typeLabel = (v: string): string => (v === "other" ? "Other" : LABELS[v] ?? v);
const typeOf = (r: ActivityLike): string => (r.category ? r.category : "other");

/** The types present in the rows, known ones in a fixed order, then the rest A to Z, "other" last. */
export function activityTypes(rows: ActivityLike[]): Array<{ value: string; label: string }> {
  const present = [...new Set(rows.map(typeOf))];
  const rank = (v: string) => (v === "other" ? 1000 : ORDER.indexOf(v) >= 0 ? ORDER.indexOf(v) : 500);
  return present.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((value) => ({ value, label: typeLabel(value) }));
}

export function filterActivity<T extends ActivityLike>(rows: T[], f: { q: string; type: string }): T[] {
  const q = f.q.trim().toLowerCase();
  return rows.filter((r) => (!f.type || typeOf(r) === f.type) && (!q || r.summary.toLowerCase().includes(q)));
}
