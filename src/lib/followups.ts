// Pure helpers for the Follow-ups page. No imports, so `node --test` can load this file directly.

export type FollowSearchRow = { name?: string | null; campaign_name?: string | null; step_label?: string | null };

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/\s+/g, " ").trim();

/** Does this row match the search? Business, campaign and step label; case-insensitive, matches anywhere, extra spaces ignored. A blank query matches every row. */
export function matchesFollowUp(row: FollowSearchRow, query: string): boolean {
  const q = norm(query);
  if (!q) return true;
  return [row.name, row.campaign_name, row.step_label].some((f) => norm(f).includes(q));
}

/** A check-back row: a lead marked Not now, due again on its date. It has no send, mark, skip or move. */
export function isCheckBack(row: { step_key?: string | null; check_back?: boolean | null }): boolean {
  return row.step_key === "check_back" || row.check_back === true;
}

// ── Headings and counts (run I fixes) ─────────────────────────────────────
// "Due" means due today or late; "coming up" means due in the next 7 days, not today. A tab and the button below it use the same count.

export type CountRow = { channel: string; bucket: string };

/** Due, late and coming-up counts for one tab. Stopped and waiting rows are in none of them. */
export function countRows(rows: CountRow[], tab: "email" | "social"): { due: number; late: number; coming: number } {
  const mine = rows.filter((r) => (tab === "email" ? r.channel === "email" : r.channel !== "email"));
  return {
    due: mine.filter((r) => r.bucket === "overdue" || r.bucket === "today").length,
    late: mine.filter((r) => r.bucket === "overdue").length,
    coming: mine.filter((r) => r.bucket === "week").length,
  };
}
export const tabLabel = (tab: "email" | "social", due: number): string => `${tab === "email" ? "Email" : "Social media"} (${due} due)`;
export const dueNowLabel = (n: number): string => `Due now (${n})`;
export const comingUpLabel = (n: number): string => `Coming up, next 7 days (${n})`;
/** The small line under the buttons; nothing when none are late. */
export const lateLine = (n: number): string => (n <= 0 ? "" : n === 1 ? "1 of these is late" : `${n} of these are late`);
