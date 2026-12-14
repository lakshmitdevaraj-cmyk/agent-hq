import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "@/lib/api";
import { jobText, queueJob, watchJob, type Job } from "@/lib/runnerJobs";

/** One button's job: `start` adds it and watches it until it is done, failed or paused; `resume` restarts a paused one. `onDone` runs when it finishes. */
export function useJob(onDone?: () => void) {
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const done = useRef(onDone); done.current = onDone;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const track = useCallback(async (first: Job) => {
    const last = await watchJob({ call: (a, p) => call(a, p), wait, cancelled: () => !alive.current, onJob: (j) => { if (alive.current) setJob(j); } }, first);
    if (alive.current && last.status === "done") done.current?.();
  }, []);
  /** Watches a job another button already queued (import, generate, review, website check). */
  const follow = useCallback(async (first: Job) => {
    setError(null);
    try { await track(first); } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : "Could not read the job"); }
  }, [track]);
  const start = useCallback(async (kind: string, payload: Record<string, unknown>) => {
    setError(null);
    try { await track(await queueJob((a, p) => call(a, p), kind, payload)); }
    catch (e) { if (alive.current) setError(e instanceof Error ? e.message : "Could not start"); }
  }, [track]);
  const resume = useCallback(async () => {
    if (!job) return;
    setError(null);
    try {
      const r = await call<{ job: Job }>("outreach.runner.resume", { id: job.id });
      await track(r.job);
    } catch (e) { if (alive.current) setError(e instanceof Error ? e.message : "Could not resume"); }
  }, [job, track]);
  const running = job?.status === "queued" || job?.status === "running";
  return { job, running, text: error ?? (job ? jobText(job) : null), error, follow, start, resume, paused: job?.status === "paused" };
}
