import { Loader2 } from "lucide-react";
import { stripText, type Job } from "@/lib/runnerJobs";

/** The large line for a job that is running, paused or just finished: what, which runner, how far. */
export default function JobStrip({ job, what, step, error, onResume, className = "" }: { job: Job | null; what?: string; step?: [number, number]; error?: string | null; onResume?: () => void; className?: string }) {
  if (!job && !error) return null;
  const running = !error && (job?.status === "queued" || job?.status === "running");
  const bad = !!error || job?.status === "failed" || job?.status === "paused";
  return (
    <div role="status" data-testid="job-line" className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm font-semibold text-fg ${bad ? "border-amber-500/60 bg-amber-500/10" : "border-primary/50 bg-primary/10"} ${className}`}>
      {running && <Loader2 size={16} className="shrink-0 animate-spin text-primary" />}
      <span className="min-w-0 flex-1">{error ?? stripText(job!, { what, step })}</span>
      {job?.status === "paused" && onResume && <button type="button" onClick={onResume} className="shrink-0 text-primary hover:underline">Resume</button>}
    </div>
  );
}
