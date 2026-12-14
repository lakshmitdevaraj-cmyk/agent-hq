// P4 part E: the screens' side of the runner jobs. A button adds ONE job (the server never adds the same one twice) and the screen watches
// it only while it runs: a poll every 3 s that stops when the job is done, failed or paused. Pure: the API call and the wait are passed in.
export type Job = { id: string; kind: string; status: "queued" | "running" | "done" | "failed" | "paused"; progress_done?: number | null; progress_total?: number | null; progress_note?: string | null; error?: string | null; paused_until?: string | null; taken_by?: string | null };
type Call = (action: string, params: Record<string, unknown>) => Promise<unknown>;

export async function queueJob(call: Call, kind: string, payload: Record<string, unknown>): Promise<Job> {
  const r = (await call("outreach.runner.enqueue", { kind, payload })) as { job: Job };
  return r.job;
}

/** Starts a campaign-wide AI job (Generate, Review). The same job left paused by the daily limit is resumed, not queued twice. */
export async function startAiJob(call: Call, kind: string, payload: Record<string, unknown>): Promise<Job> {
  const job = await queueJob(call, kind, payload);
  if (job.status === "paused") await call("outreach.runner.resume", { id: job.id });
  return job;
}

/** The runner job that continues a paused campaign job of the old kinds; null for what still runs elsewhere. */
export function resumeAs(task: string, params: Record<string, unknown>): [string, Record<string, unknown>] | null {
  const ids = Array.isArray(params.email_ids) ? { email_ids: params.email_ids } : {};
  if (task === "draft") return ["write_email", { campaign_id: params.campaign_id }];
  if (task === "review") return ["review_drafts", { campaign_id: params.campaign_id, ...ids }];
  return null;
}

export const POLL_MS = 3000;
export const MAX_POLLS = 200; // 10 minutes: past that the screen stops asking; the job carries on and the next page open shows its state

/** Polls one job until it is done, failed or paused (or `cancelled`). Calls `onJob` with every state. Returns the last state. */
export async function watchJob(o: { call: Call; wait: (ms: number) => Promise<void>; cancelled?: () => boolean; onJob: (j: Job) => void }, first: Job): Promise<Job> {
  let job = first;
  o.onJob(job);
  for (let i = 0; i < MAX_POLLS && (job.status === "queued" || job.status === "running") && !o.cancelled?.(); i++) {
    await o.wait(POLL_MS);
    if (o.cancelled?.()) break;
    const r = (await o.call("outreach.runner.jobs", { ids: [job.id] })) as { jobs: Job[] };
    if (!r.jobs[0]) break;
    job = r.jobs[0];
    o.onJob(job);
  }
  return job;
}

const WHAT: Record<string, string> = {
  write_email: "Writing emails", write_reply: "Writing the reply", write_social: "Writing the message", review_drafts: "Reviewing drafts", lead_import: "Importing leads", browser_check: "Taking the picture",
  site_check_campaign: "Checking websites", recheck_drafts: "Re-checking drafts", screenshot_cleanup: "Cleaning up pictures", ping: "Checking the runner",
};
const FAILED: Record<string, string> = {
  gemini_key_refused: "Gemini refused the key. Check it in Settings.", gemini_rate_limited: "Gemini is busy. Try again in a minute.", gemini_unavailable: "Gemini is not answering. Try again later.",
  gemini_timeout: "Gemini took too long. Try again.", do_not_contact: "This business asked not to be contacted.", paused: "Paused: they said not now.", replied: "This business already replied.", opted_out: "This address opted out.",
  fit_flagged: "This business is flagged. Keep it first, then write.", lead_not_found: "The lead is gone.", no_channel_link: "There is no page for that channel.", reply_empty: "The reply has no text to answer.",
  reply_not_found: "The reply is gone.", settings_missing: "Settings are missing something the writer needs.", bad_payload: "The request was not complete.",
  lead_search_failed: "The lead search failed.", lead_search_timeout: "The lead search took too long.", apify_key_missing: "Add the Apify key in Settings.",
  all_checks_failed: "Every draft failed the checks. Edit by hand.", apify_run_failed: "The browser check failed.", apify_timeout: "The browser check took too long.",
};

/** Shown when the fallback ran a job. */
export const NETLIFY_NOTE = "InstaBox and GitHub didn't take this job, so Netlify ran it.";

const RUNNER: Record<string, string> = { instabox: "InstaBox", github: "GitHub", netlify: "Netlify", mac: "This Mac" };

/** The status strip: "Writing … · InstaBox · 1 of 2". A screen that runs one job per channel passes its own `what` and `step`. */
export function stripText(j: Job, o: { what?: string; step?: [number, number] } = {}): string {
  if (j.status !== "queued" && j.status !== "running") return jobText(j);
  const what = o.what ?? WHAT[j.kind] ?? "Working";
  if (j.status === "queued") return `${what} · waiting for a runner`;
  const count = o.step ? `${o.step[0]} of ${o.step[1]}` : j.progress_total ? `${j.progress_done ?? 0} of ${j.progress_total}` : "";
  return [what, j.taken_by ? RUNNER[j.taken_by] ?? j.taken_by : "starting", count].filter(Boolean).join(" · ");
}

/** One line for a job: what it is doing, how far it got, or why it stopped. */
export function jobText(j: Job): string {
  const what = WHAT[j.kind] ?? "Working";
  if (j.status === "queued") return `${what}: waiting for a runner…`;
  if (j.status === "running") return j.progress_total ? `${what} ${j.progress_done ?? 0} of ${j.progress_total}…` : `${what}…`;
  if (j.status === "paused") return "Paused until tomorrow (Gemini's daily limit).";
  if (j.status === "done") return `${what}: done.${j.taken_by === "netlify" ? ` ${NETLIFY_NOTE}` : ""}`;
  return (j.error && FAILED[j.error]) || `${what}: did not finish${j.error ? ` (${j.error})` : ""}.`;
}
