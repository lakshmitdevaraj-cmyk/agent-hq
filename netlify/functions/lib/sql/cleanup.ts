// P3 run K (V9, section 4): the daily cleanup. `purge_old_records()` (migration 0010) deletes what is past its keeping time:
// raw webhook events and "webhook received" History entries after 30 days, other system entries after 90 days. Outreach History,
// emails, replies and leads are never touched. The scheduled function (`purge-daily.ts`) calls `runCleanup`; the result is kept as one
// row `last_cleanup` in outreach_settings (when, and how many of each kind were removed) so Settings > History can show it.
import type { Q } from "./leads.ts";

type Row = Record<string, unknown>;
export type CleanupAction = "outreach.cleanup.last";
export const CLEANUP_ACTIONS: CleanupAction[] = ["outreach.cleanup.last"];
export const LAST_CLEANUP = "last_cleanup";

export type CleanupResult = { at: string; removed: Record<string, number>; total: number };

/** Runs the cleanup as of `now` and records the result. Returns what was removed. */
export async function runCleanup(q: Q, now: Date = new Date()): Promise<CleanupResult> {
  const rows = await q`select kind, deleted::int as deleted from purge_old_records(${now.toISOString()}::timestamptz)`;
  const removed: Record<string, number> = {};
  for (const r of rows as unknown as Row[]) removed[String(r.kind)] = Number(r.deleted);
  const result: CleanupResult = { at: now.toISOString(), removed, total: Object.values(removed).reduce((s, n) => s + n, 0) };
  await q`insert into outreach_settings (key, data) values (${LAST_CLEANUP}, ${q.json(result as never)}) on conflict (key) do update set data = excluded.data`;
  return result;
}

export async function lastCleanup(q: Q): Promise<CleanupResult | null> {
  const [r] = await q`select data from outreach_settings where key = ${LAST_CLEANUP}`;
  return (r?.data as CleanupResult | undefined) ?? null;
}

export async function runCleanupAction(q: Q, action: CleanupAction): Promise<unknown> {
  if (action === "outreach.cleanup.last") return { last: await lastCleanup(q) };
  throw new Error(`unknown cleanup action: ${action}`);
}
