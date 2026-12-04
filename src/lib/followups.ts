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
