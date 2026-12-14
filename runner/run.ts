// P4 part A: the runner loop. `runOnce` takes one job, runs its handler and writes the result back. `drain` keeps taking
// jobs until none are left or a cap is reached (every runner start); `runUntilEmpty` has no cap (the Mac command).
// The same code runs on InstaBox, GitHub Actions and the Mac.
// It prints through `logEvent` only (ids, kinds, counts, timings, codes). Handlers may only throw: an Error's message is
// NEVER printed or stored, only its short `code` (or "handler_failed").
import { claim, ensureDailyCleanup, fail, finish, pause, progress, requeue, saveState, touch, type Runner } from "../netlify/functions/lib/sql/runnerjobs.ts";
import type { Q } from "../netlify/functions/lib/sql/leads.ts";
import { logEvent, stdout, type Out } from "./log.ts";
import { loadServiceKeys } from "./keys.ts";

type Row = Record<string, unknown>;

/** A handler throws this when it has to wait (the Gemini daily limit): the job is paused, not failed. */
export class PauseJob extends Error {
  until: Date;
  note: string;
  constructor(until: Date, note: string) { super("pause"); this.until = until; this.note = note; }
}

/** Thrown by `checkTime` when the run's time is nearly up: the job goes back in the queue and carries on where it stopped. */
export class Requeue extends Error {
  constructor() { super("requeue"); }
}

export type Ctx = {
  job: Row; payload: Row; q: Q; by: Runner; progress: (p: { done: number; total: number; note?: string | null }) => Promise<void>;
  /** Kept on the job between runs. */ state: Row; saveState: (patch: Row) => Promise<void>;
  /** Call at a point where stopping loses nothing. Only a run with a deadline (Netlify) ever stops here. */ checkTime: () => void;
};
export type Handler = (ctx: Ctx) => Promise<void>;
export type RunOpts = { by: Runner; handlers: Record<string, Handler>; kinds?: string[]; id?: string; deadlineMs?: number; out?: Out; heartbeatMs?: number; /** Tests only: replaces the real timer, so a test can fire a beat by hand instead of waiting for time. */ schedule?: (tick: () => Promise<void>, ms: number) => () => void };
/** The job is written to at least this often while its handler runs, even inside one long outside call (the stale limit is 10 minutes). */
export const HEARTBEAT_MS = 60_000;

const CODE_RE = /^[a-z0-9_]{1,60}$/;

export async function runOnce(q: Q, o: RunOpts): Promise<{ ran: boolean; status?: string }> {
  const out = o.out ?? stdout;
  const job = await claim(q, { by: o.by, kinds: o.kinds, id: o.id });
  if (!job) { logEvent(out, "no_job", { by: o.by }); return { ran: false }; }
  const id = job.id as string, kind = job.kind as string, t0 = Date.now();
  logEvent(out, "job_started", { job: id, kind, by: o.by });
  const handler = o.handlers[kind];
  // While the handler runs, a timer touches the job's heartbeat, so a handler stuck in one long call still counts as alive.
  // It runs only while a job runs (never idle, so it cannot keep the database awake). If another runner has taken the job over,
  // the touch fails: this runner then writes nothing more to it.
  const attempts = Number(job.attempts);
  let lost = false;
  const tick = () => touch(q, id, attempts).then((ok) => { if (!ok) lost = true; }, () => {});
  const stopBeat = (o.schedule ?? ((t, ms) => { const h = setInterval(t, ms); return () => clearInterval(h); }))(tick, o.heartbeatMs ?? HEARTBEAT_MS);
  try {
    if (!handler) throw Object.assign(new Error("unknown"), { code: "unknown_kind" });
    const deadline = o.deadlineMs === undefined ? Infinity : t0 + o.deadlineMs;
    const state = { ...((job.state ?? {}) as Row) };
    await handler({ job, payload: (job.payload ?? {}) as Row, q, by: o.by, progress: (p) => progress(q, id, p),
      state, saveState: async (patch) => { Object.assign(state, patch); await saveState(q, id, patch); }, checkTime: () => { if (Date.now() > deadline) throw new Requeue(); } });
    stopBeat();
    if (lost) { logEvent(out, "job_lost", { job: id, kind, ms: Date.now() - t0 }); return { ran: true, status: "lost" }; }
    await finish(q, id);
    logEvent(out, "job_done", { job: id, kind, ms: Date.now() - t0 });
    return { ran: true, status: "done" };
  } catch (e) {
    stopBeat();
    if (lost) { logEvent(out, "job_lost", { job: id, kind, ms: Date.now() - t0 }); return { ran: true, status: "lost" }; }
    if (e instanceof Requeue) {
      await requeue(q, id);
      logEvent(out, "job_requeued", { job: id, kind, ms: Date.now() - t0 });
      return { ran: true, status: "requeued" };
    }
    if (e instanceof PauseJob) {
      await pause(q, id, { until: e.until, note: e.note });
      logEvent(out, "job_paused", { job: id, kind, note: e.note, ms: Date.now() - t0 });
      return { ran: true, status: "paused" };
    }
    const c = (e as { code?: unknown })?.code;
    const errCode = typeof c === "string" && CODE_RE.test(c) ? c : typeof c === "number" ? String(c) : "handler_failed";
    await fail(q, id, errCode);
    logEvent(out, "job_failed", { job: id, kind, code: errCode, ms: Date.now() - t0 });
    return { ran: true, status: "failed" };
  }
}

/** A runner start takes at most this many jobs, and starts no new one after this long. With the longest single job (a browser
 *  check waits 60 minutes at most) that stays inside InstaBox's 120 minutes and the GitHub job's 120-minute timeout. */
export const MAX_JOBS = 25;
export const MAX_RUN_MS = 20 * 60_000;

export type DrainOpts = RunOpts & { maxJobs?: number; maxMs?: number; /** Tests only. */ now?: () => number };

/** Takes queued jobs one after another (each under the row lock), including ones queued while it runs. */
export async function drain(q: Q, o: DrainOpts): Promise<{ ran: number }> {
  const now = o.now ?? Date.now, maxJobs = o.maxJobs ?? MAX_JOBS, maxMs = o.maxMs ?? MAX_RUN_MS, t0 = now();
  let ran = 0;
  while (ran < maxJobs && now() - t0 < maxMs) { const r = await runOnce(q, o); if (!r.ran) break; ran++; }
  logEvent(o.out ?? stdout, "finished", { ran });
  return { ran };
}

export async function runUntilEmpty(q: Q, o: RunOpts): Promise<{ ran: number }> {
  return drain(q, { ...o, maxJobs: Infinity, maxMs: Infinity });
}

/** Everything a runner start does: queue the daily screenshot cleanup if due, fill in missing keys, take the jobs. */
export async function startRun(q: Q, o: DrainOpts & { untilEmpty?: boolean; env?: Record<string, string | undefined> }): Promise<{ ran: number }> {
  await ensureDailyCleanup(q).catch(() => false); // at most once a day, by whichever runner starts (no timer)
  await loadServiceKeys(q, o.env ?? process.env);
  return o.untilEmpty ? runUntilEmpty(q, o) : drain(q, o);
}
