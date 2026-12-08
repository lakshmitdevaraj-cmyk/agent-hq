// P4 part F4 (F29, migration 0032): counts of what we use of each outside service. Counts only: no text, no lead data, no keys.
// The DAY of a count is the day the SERVICE resets, worked out here (not by the database): Gemini's day resets at midnight Pacific
// (1:30 pm IST in winter, 12:30 pm IST in summer), the others at midnight UTC. A monthly service is summed from its billing day
// (Settings) when read. Never call this inside a request's own transaction: it is its own statement, so a count never waits behind a write.
import type { Q } from "./sql/leads.ts";

/** The time zone in which a service's own day resets. A service not listed resets at midnight UTC. */
export const RESET_ZONE: Record<string, string> = { gemini: "America/Los_Angeles" };

/** YYYY-MM-DD of `now` in the service's reset time zone. */
export function usageDay(service: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: RESET_ZONE[service] ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export type CountOpts = { calls?: number; bytes?: number; source?: "app" | "runner"; now?: Date };

/** Adds to today's count of one service (on the service's own day). A failure to count never fails the work it counts. */
export async function countUsage(q: Q, service: string, o: CountOpts = {}): Promise<void> {
  const day = usageDay(service, o.now ?? new Date());
  try {
    await q`select usage_add(${service}, ${day}::date, ${Math.trunc(o.calls ?? 1)}, ${Math.trunc(o.bytes ?? 0)}, ${o.source ?? "app"})`;
  } catch { /* counting is a note on the side, never a reason to fail a send or a draft */ }
}
