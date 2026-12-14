// The Netlify fallback's side of the job queue (item 14): when it may take a job, and running it. Database only: nothing here or
// below may import Netlify Blobs. It claims like every other runner (skip locked), so one job runs once.
import { NETLIFY_AFTER_MINUTES } from "../netlify/functions/lib/runnerwake.ts";
import { NETLIFY_NOTE } from "../src/lib/runnerJobs.ts";
import type { Q } from "../netlify/functions/lib/sql/leads.ts";
import { runOnce } from "./run.ts";
import { handlers } from "./kinds.ts";
import { loadServiceKeys } from "./keys.ts";

/** A background function is stopped at 15 minutes: long jobs put themselves back well before that. */
export const NETLIFY_DEADLINE_MS = 12 * 60_000;

/** Only a job that waited its 5 minutes, or one Netlify itself put back to carry on. */
export async function netlifyMayRun(q: Q, id: string): Promise<boolean> {
  const r = await q`select 1 as x from runner_jobs where id = ${id} and status = 'queued'
    and (state->>'netlify_continue' = 'true' or coalesce((state->>'queued_at')::timestamptz, created_at) <= now() - make_interval(mins => ${NETLIFY_AFTER_MINUTES}))`;
  return r.length === 1;
}

const BANNER: Record<string, string> = { write_email: "generate", review_drafts: "review", site_check_campaign: "sitecheck" };

/** Adds the note to the campaign page's banner when the job was one of those that have one. */
async function noteBanner(q: Q, id: string): Promise<void> {
  const [j] = await q`select kind, payload from runner_jobs where id = ${id}`;
  const kind = BANNER[j?.kind as string], campaign = (j?.payload as { campaign_id?: string; lead_id?: string } | undefined);
  if (!kind || !campaign?.campaign_id || campaign.lead_id) return;
  await q`update campaign_jobs set data = data || jsonb_build_object('message', btrim(coalesce(data->>'message', '') || ' ' || ${NETLIFY_NOTE}::text))
    where campaign_id = ${campaign.campaign_id} and kind = ${kind}`;
}

/** Takes and runs that one job. Returns what happened ("requeued" = call again), or "not_mine". */
export async function runOnNetlify(q: Q, id: string, env: Record<string, string | undefined> = process.env): Promise<string> {
  if (!(await netlifyMayRun(q, id))) return "not_mine";
  await loadServiceKeys(q, env);
  const r = await runOnce(q, { by: "netlify", id, handlers, deadlineMs: NETLIFY_DEADLINE_MS });
  if (r.status === "done") await noteBanner(q, id);
  return r.status ?? "not_mine";
}
