// P4 part B: waking a runner. Only when there is work, never on a timer.
//   1. When a job is added: ONE InstaBox `exec` that starts the runner detached (nohup, output to a file). The call can take a
//      while (it wakes a paused machine), so the app does not wait for it (`startRunnerNoWait`). Any 4xx/5xx/409 (incl.
//      machine_cooldown) or a network error means "not started", and GitHub Actions is dispatched at once.
//   2. While a job is being watched (`watchJobs`, called by the action a page already polls for a running job): a job still
//      queued after 2 minutes gets a GitHub dispatch. No background timer.
//   3. The Mac command (runner/mac.mjs) is the last resort, run by hand.
// Which Neon project the box works on (Netlify variables, both optional):
//   INSTABOX_RUNNER_PROJECT  unset = the command as it always was; alcance-test | alcance-live = named to the runner; anything
//                            else = InstaBox is not started (GitHub backup).
//   INSTABOX_RUNNER_DIR      the folder on the box. alcance-live REQUIRES one of its own: never the test clone ~/agent-hq.
// A runner takes a job under a row lock (lib/sql/runnerjobs.ts), so a wake that arrives late or twice is harmless. What was
// tried is kept in `runner_jobs.wake_state` (status numbers and times only). A key never reaches a record, an error or a log.
import type { Q } from "./sql/leads.ts";

type Row = Record<string, unknown>;
export type WakeEnv = Record<string, string | undefined>;
export type WakeDeps = { fetch?: typeof fetch; env?: WakeEnv };

export const IBX_BASE = "https://api.instabox.sh";
/** A job still queued after this long gets the GitHub backup. */
export const BACKUP_AFTER_MINUTES = 2;
/** Still queued after this long (InstaBox and GitHub both had their turn): Netlify runs it itself. */
export const NETLIFY_AFTER_MINUTES = 5;
/** At most this many GitHub dispatches in any hour, whatever is queued: Actions minutes cannot be burnt by a loop. */
export const MAX_DISPATCH_PER_HOUR = 10;
const LEASE_SECONDS = 3600;
const WORKFLOW = "runner.yml";
const WORKFLOW_FILE = /^[A-Za-z0-9_.-]{1,60}\.ya?ml$/;
const SAFE_DIR = /^[~/A-Za-z0-9._-]{1,80}$/;
const TEST_DIR = "~/agent-hq";
const PROJECTS = ["alcance-test", "alcance-live"];

/** The one command that starts a runner on the box, or why there is none. */
function boxCommand(env: WakeEnv): { cmd: string; project: string } | { why: "bad_project" | "bad_dir" } {
  const project = env.INSTABOX_RUNNER_PROJECT ?? "";
  if (project && !PROJECTS.includes(project)) return { why: "bad_project" };
  const own = env.INSTABOX_RUNNER_DIR && SAFE_DIR.test(env.INSTABOX_RUNNER_DIR) ? env.INSTABOX_RUNNER_DIR : "";
  if (project === "alcance-live") {
    const parts = own.replace(/\/+$/, "").split("/");
    if (!own || parts.includes("..") || parts[parts.length - 1] === "agent-hq") return { why: "bad_dir" };
  }
  const dir = own || TEST_DIR;
  const run = "nohup setsid node runner/local.mjs --by instabox >> ~/runner.log 2>&1 & echo launched";
  const pull = "(git pull -q --ff-only >/dev/null 2>&1 || true);";
  // With a project named, a missing folder stops the command instead of running from wherever the shell happens to be.
  return { project, cmd: project ? `cd ${dir} || exit 1; ${pull} ALCANCE_PROJECT=${project} ${run}` : `cd ${dir} && ${pull} ${run}` };
}

const envOf = (d: WakeDeps): WakeEnv => d.env ?? (process.env as WakeEnv);
const doFetch = (d: WakeDeps): typeof fetch => d.fetch ?? fetch;

async function note(q: Q, id: string, key: "instabox" | "github", value: Row): Promise<void> {
  await q`update runner_jobs set wake_state = wake_state || ${q.json({ [key]: value } as never)}, updated_at = now() where id = ${id}`;
}

/** InstaBox: find the machine, start the runner on it detached. Returns started / failed / not_configured. */
async function wakeInstabox(q: Q, id: string, d: WakeDeps): Promise<"started" | "failed" | "not_configured"> {
  const env = envOf(d), key = env.INSTABOX_API_KEY;
  if (!key) { await note(q, id, "instabox", { ok: false, at: new Date().toISOString(), why: "not_configured" }); return "not_configured"; }
  const box = boxCommand(env);
  if ("why" in box) { await note(q, id, "instabox", { ok: false, at: new Date().toISOString(), why: box.why }); return "failed"; }
  const headers = { "X-API-Key": key, "Content-Type": "application/json" };
  let status = 0, launched = true, lease = false;
  try {
    const list = await doFetch(d)(`${IBX_BASE}/v1/machines`, { method: "GET", headers, signal: AbortSignal.timeout(20_000) });
    status = list.status;
    if (list.status === 200) {
      const j = (await list.json()) as unknown;
      const arr = Array.isArray(j) ? j : ((j as Row)?.machines ?? (j as Row)?.items ?? []) as Row[];
      const name = env.INSTABOX_MACHINE || "shiftforge";
      const m = (arr as Row[]).find((x) => x.name === name);
      if (m?.id) {
        // Item 28: InstaBox pauses 30 idle minutes after the last API call, even mid-job. An activity lease (at most an hour) stops that.
        // A refused lease never stops the job: it is only recorded.
        lease = await doFetch(d)(`${IBX_BASE}/v1/machines/${encodeURIComponent(String(m.id))}/activity-leases/alcance-job-${encodeURIComponent(id)}`, { method: "PUT", headers, body: JSON.stringify({ ttlSeconds: LEASE_SECONDS }), signal: AbortSignal.timeout(20_000) }).then((x) => x.ok, () => false);
        const r = await doFetch(d)(`${IBX_BASE}/v1/machines/${encodeURIComponent(String(m.id))}/exec`, { method: "POST", headers, body: JSON.stringify({ cmd: box.cmd }), signal: AbortSignal.timeout(55_000) });
        status = r.status;
        if (box.project && r.status === 200) {
          const answer = (await r.json().catch(() => null)) as Row | null;
          const exit = answer?.exitCode ?? answer?.exit_code;
          if (typeof exit === "number" && exit !== 0) launched = false;
        }
      } else status = 404;
    }
  } catch { status = 0; }
  const ok = status >= 200 && status < 300 && launched;
  await note(q, id, "instabox", { ok, at: new Date().toISOString(), status, lease });
  return ok ? "started" : "failed";
}

/** Takes the one GitHub dispatch slot of a job, then dispatches. `afterMinutes` 0 = at once (InstaBox said no). */
async function dispatchGithub(q: Q, id: string, d: WakeDeps, afterMinutes: number): Promise<"dispatched" | "not_configured" | "skipped"> {
  const env = envOf(d), token = env.GITHUB_DISPATCH_TOKEN, repo = env.GITHUB_REPO;
  if (!token || !repo || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return "not_configured";
  // One update decides who dispatches. Only a job still queued, ONCE per job (a failed dispatch is not repeated: it may have gone
  // through), and no more than MAX_DISPATCH_PER_HOUR in the last hour across all jobs.
  const got = await q`update runner_jobs set wake_state = wake_state || ${q.json({ github: { ok: null, at: new Date().toISOString() } } as never)}, updated_at = now()
    where id = ${id} and status = 'queued' and coalesce((state->>'queued_at')::timestamptz, created_at) <= now() - make_interval(mins => ${afterMinutes})
      and wake_state->'github' is null
      and (select count(*) from runner_jobs where (wake_state->'github'->>'at')::timestamptz > now() - interval '1 hour') < ${MAX_DISPATCH_PER_HOUR}
    returning id`;
  if (got.length === 0) return "skipped";
  let status = 0;
  try {
    const r = await doFetch(d)(`https://api.github.com/repos/${repo}/actions/workflows/${env.GITHUB_WORKFLOW_FILE && WORKFLOW_FILE.test(env.GITHUB_WORKFLOW_FILE) ? env.GITHUB_WORKFLOW_FILE : WORKFLOW}/dispatches`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "alcance-runner", "Content-Type": "application/json" },
      body: JSON.stringify({ ref: env.GITHUB_WORKFLOW_REF || "main", inputs: { by: "github" } }),
      signal: AbortSignal.timeout(20_000),
    });
    status = r.status;
  } catch { status = 0; }
  await note(q, id, "github", { ok: status === 204, at: new Date().toISOString(), status });
  return "dispatched";
}

/** After a job is added: InstaBox first; if it did not start, GitHub at once. Returns what happened. */
export async function startRunner(q: Q, id: string, d: WakeDeps = {}): Promise<{ instabox: string; github?: string }> {
  const instabox = await wakeInstabox(q, id, d);
  if (instabox === "started") return { instabox };
  const gh = await dispatchGithub(q, id, d, 0);
  return { instabox, github: gh === "skipped" ? undefined : gh };
}

/** The same, without waiting: the app's answer does not depend on it. Errors are swallowed (the 2-minute backup covers a lost wake). */
export function startRunnerNoWait(q: Q, id: string, d: WakeDeps = {}): void {
  startRunner(q, id, d).catch(() => {});
}

/** Called while a page watches its jobs: dispatches the GitHub backup for jobs still queued after 2 minutes. */
export async function watchJobs(q: Q, ids: string[], d: WakeDeps = {}): Promise<{ dispatched: number }> {
  if (ids.length === 0) return { dispatched: 0 };
  const due = await q`select id from runner_jobs where id = any(${ids}::uuid[]) and status = 'queued' and coalesce((state->>'queued_at')::timestamptz, created_at) <= now() - make_interval(mins => ${BACKUP_AFTER_MINUTES})`;
  let dispatched = 0;
  for (const r of due) if ((await dispatchGithub(q, r.id as string, d, BACKUP_AFTER_MINUTES)) === "dispatched") dispatched++;
  return { dispatched };
}

/** One look at a waiting job, by the watcher: acts only by the job's age in the database, so calling it early does nothing. */
export async function watchStep(q: Q, id: string, d: WakeDeps = {}): Promise<"done" | "wait" | "run_netlify"> {
  const [j] = await q`select status, extract(epoch from now() - coalesce((state->>'queued_at')::timestamptz, created_at)) as age from runner_jobs where id = ${id}`;
  if (!j || j.status !== "queued") return "done";
  if (Number(j.age) >= NETLIFY_AFTER_MINUTES * 60) return "run_netlify";
  if (Number(j.age) >= BACKUP_AFTER_MINUTES * 60) await dispatchGithub(q, id, d, BACKUP_AFTER_MINUTES);
  return "wait";
}

/** Starts one of the app's own background functions with a job id. Never throws; without the site's address (local) it does nothing. */
export async function callFunction(name: "runner-watch-background" | "runner-run-background", id: string, d: WakeDeps = {}): Promise<void> {
  const base = envOf(d).URL;
  if (!base) return;
  try {
    await doFetch(d)(`${base.replace(/\/+$/, "")}/.netlify/functions/${name}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }), signal: AbortSignal.timeout(5000) });
  } catch { /* the job stays queued; the next runner start takes it */ }
}
