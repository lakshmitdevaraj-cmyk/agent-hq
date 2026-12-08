// P4 part B: the job actions (command.ts, DATA_BACKEND=sql only). Every one needs the normal sign-in (the handler's key check, 401),
// and a key's scope (lib/sql/access.ts): enqueue is "send" (it wakes a runner and can spend), jobs and resume are "drafts".
//   outreach.runner.enqueue {kind, payload}  adds a job (known kinds, ids-only payload), wakes a runner, never the same job twice
//   outreach.runner.jobs    {ids}            progress of those jobs; also sends the GitHub backup for a job still queued after 2 minutes
//   outreach.runner.resume  {id}             the Resume button of a paused job
import { CampaignError } from "./campaigns.ts";
import type { Q } from "./leads.ts";
import { changeNumber, enqueue, list, resume } from "./runnerjobs.ts";
import { RULES_VERSION } from "../messagerules.ts";
import { startRunner, watchJobs, type WakeDeps } from "../runnerwake.ts";

type Row = Record<string, unknown>;
export type RunnerAction = "outreach.runner.enqueue" | "outreach.runner.jobs" | "outreach.runner.resume" | "outreach.emails.recheck_status" | "outreach.changes";
export const RUNNER_ACTIONS: RunnerAction[] = ["outreach.runner.enqueue", "outreach.runner.jobs", "outreach.runner.resume", "outreach.emails.recheck_status", "outreach.changes"];
/** The kinds a runner can do (runner/kinds.ts). A new kind is added in both places. */
export const RUNNER_KINDS = ["ping", "site_check_campaign", "recheck_drafts", "browser_check", "screenshot_cleanup", "write_email", "write_reply", "write_social"];
export const MAX_WAITING_JOBS = 50;
const MAX_IDS = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** How long the app waits for the InstaBox call before answering; the GitHub backup covers a lost wake. */
const WAKE_WAIT_MS = 8000;

const fail = (status: number, message: string, code?: string): never => { throw new CampaignError(status, message, code ? { code } : undefined); };

export async function runRunnerAction(q: Q, action: RunnerAction, p: Row, deps: WakeDeps = {}): Promise<unknown> {
  switch (action) {
    case "outreach.runner.enqueue": {
      const kind = typeof p.kind === "string" ? p.kind : "";
      if (!RUNNER_KINDS.includes(kind)) return fail(400, "unknown job kind", "unknown_kind");
      const payload = (p.payload ?? {}) as Row;
      if (typeof payload !== "object" || Array.isArray(payload)) return fail(400, "payload must be an object of ids", "payload_not_ids");
      // The same job twice is the same job (a double click must not start the work, or the Apify bill, twice).
      const [same] = await q`select id, kind, status, created_at from runner_jobs where kind = ${kind} and payload = ${q.json(payload as never)} and status in ('queued', 'running', 'paused') limit 1`;
      if (same) return { job: same, duplicate: true };
      const [{ c }] = await q`select count(*)::int as c from runner_jobs where status in ('queued', 'running', 'paused')`;
      if ((c as number) >= MAX_WAITING_JOBS) return fail(429, "too many jobs are waiting", "too_many_jobs");
      const job = await enqueue(q, { kind, payload });
      // Do not wait long for InstaBox (it may be waking a paused machine); the 2-minute GitHub backup covers a lost wake.
      const wake = await Promise.race([startRunner(q, job.id as string, deps), new Promise<{ pending: true }>((r) => setTimeout(() => r({ pending: true }), WAKE_WAIT_MS))]);
      return { job, wake };
    }
    case "outreach.runner.jobs": {
      const ids = Array.isArray(p.ids) ? p.ids : [];
      if (ids.length > MAX_IDS || ids.some((x) => typeof x !== "string" || !UUID.test(x))) return fail(400, "ids must be up to 50 job ids", "bad_ids");
      const { dispatched } = await watchJobs(q, ids as string[], deps);
      return { jobs: await list(q, { ids: ids as string[] }), backup_dispatched: dispatched };
    }
    case "outreach.emails.recheck_status": {
      // Read only: how many unsent drafts were last checked under older rules, and the job (if any) that is about to re-check them.
      const cid = typeof p.campaign_id === "string" && p.campaign_id ? p.campaign_id : null;
      const [{ n }] = await q`select count(*)::int as n from emails where status = 'drafted' and not is_duplicate and rules_version is distinct from ${RULES_VERSION} and (${cid}::text is null or campaign_id = ${cid})`;
      const [job] = await q`select id, status, progress_done, progress_total from runner_jobs where kind = 'recheck_drafts' and status in ('queued', 'running', 'paused')
        and (payload->>'campaign_id' is null or ${cid}::text is null or payload->>'campaign_id' = ${cid}) order by created_at desc limit 1`;
      return { stale: n, job: job ?? null };
    }
    case "outreach.changes": return { n: await changeNumber(q) }; // read only: the number a returning tab compares (migration 0028/0031)
    case "outreach.runner.resume": {
      const id = typeof p.id === "string" && UUID.test(p.id) ? p.id : fail(400, "id must be a job id", "bad_ids");
      await resume(q, id);
      return { job: (await list(q, { ids: [id] }))[0] };
    }
  }
}
