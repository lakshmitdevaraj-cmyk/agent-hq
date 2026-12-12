// After a rules change, opening a campaign page re-checks its stale drafts by itself: ONE read (how many are stale), and if some are,
// ONE recheck_drafts job (the server never adds the same job twice), followed only while that job runs. No button.
// Pure: the API call, the wait and the clock are passed in, so a test can run it with a fake clock.
export type RecheckState = { phase: "idle" | "running"; total: number; done: number };
type Call = (action: string, params: Record<string, unknown>) => Promise<unknown>;
type Status = { stale: number; job: { id: string; status: string; progress_done?: number; progress_total?: number } | null };
type Jobs = { jobs: Array<{ id: string; status: string; progress_done?: number; progress_total?: number }> };

const lookedAt = new Map<string, number>(); // when a campaign was last found with nothing stale: not asked again for 10 minutes (moving between pages makes no call)
export const LOOK_EVERY_MS = 600_000;
const active = new Set<string>(); // campaigns being re-checked by this page right now: at most one at a time
export const MAX_POLLS = 100;

export async function autoRecheck(o: { campaignId: string; call: Call; onState: (s: RecheckState) => void; onDone: () => void; wait: (ms: number) => Promise<void>; cancelled: () => boolean; pollMs?: number; now?: () => number }): Promise<void> {
  const now = o.now ?? Date.now;
  if (active.has(o.campaignId) || now() - (lookedAt.get(o.campaignId) ?? -Infinity) < LOOK_EVERY_MS) return;
  active.add(o.campaignId);
  try {
    const status = (await o.call("outreach.emails.recheck_status", { campaign_id: o.campaignId })) as Status;
    if (o.cancelled()) return;
    if (!status.stale && !status.job) { lookedAt.set(o.campaignId, now()); return; }
    let id = status.job?.id;
    if (!id) {
      const r = (await o.call("outreach.runner.enqueue", { kind: "recheck_drafts", payload: { campaign_id: o.campaignId } })) as { job: { id: string } };
      id = r.job.id;
    }
    let total = status.job?.progress_total || status.stale, done = status.job?.progress_done ?? 0;
    o.onState({ phase: "running", total, done });
    for (let i = 0; i < MAX_POLLS && !o.cancelled(); i++) {
      await o.wait(o.pollMs ?? 3000);
      if (o.cancelled()) return;
      const j = ((await o.call("outreach.runner.jobs", { ids: [id] })) as Jobs).jobs[0];
      if (!j) break;
      total = j.progress_total || total; done = j.progress_done ?? done;
      if (j.status === "done") { o.onState({ phase: "idle", total, done }); o.onDone(); return; }
      if (j.status === "failed" || j.status === "paused") break; // nothing more to watch; the next page open tries once more
      o.onState({ phase: "running", total, done });
    }
    o.onState({ phase: "idle", total, done });
  } finally { active.delete(o.campaignId); }
}
