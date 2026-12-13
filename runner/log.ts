// P4: what a runner may print. GitHub Actions logs are PUBLIC, so a runner prints job ids, kinds, counts, timings and short
// error codes, and nothing else. `logEvent` keeps only the fields below, with values of the right shape; any other field is
// dropped and a value of the wrong shape prints as "redacted". `leaks` is the scanner the tests (and the proof) use.
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g;

/** Reasons a piece of output must not be printed (empty = clean). */
export function leaks(text: string): string[] {
  const t = String(text).replace(UUID, "ID");
  const found: string[] = [];
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(t)) found.push("email");
  if (/https?:\/\//i.test(t) || /\bwww\.[a-z0-9-]+\.[a-z]{2,}/i.test(t)) found.push("url");
  if (/\bsk-[A-Za-z0-9_-]{16,}/.test(t) || /\bAIza[0-9A-Za-z_-]{20,}/.test(t) || /\bapify_api_[A-Za-z0-9]{16,}/.test(t) || /\b(?:ghp|github_pat|gho)_[A-Za-z0-9_]{16,}/.test(t) || /\b[A-Za-z0-9_-]{32,}\b/.test(t)) found.push("key");
  if (/(?:\b[A-Za-z]{2,}[,.]?\s+){4,}[A-Za-z]{2,}\b/.test(t)) found.push("text");
  if (/\b[A-Z][a-z]{2,} [A-Z][a-z]{2,}\b/.test(t)) found.push("name");
  return found;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CODE = /^[a-z0-9_]{1,60}$/;
const FIELDS: Record<string, (v: unknown) => boolean> = {
  job: (v) => typeof v === "string" && ID.test(v),
  kind: (v) => typeof v === "string" && CODE.test(v),
  status: (v) => typeof v === "string" && ["queued", "running", "done", "failed", "paused"].includes(v),
  by: (v) => typeof v === "string" && ["instabox", "github", "mac", "netlify"].includes(v),
  code: (v) => typeof v === "string" && CODE.test(v),
  note: (v) => typeof v === "string" && CODE.test(v),
  done: (v) => typeof v === "number" && Number.isFinite(v),
  total: (v) => typeof v === "number" && Number.isFinite(v),
  count: (v) => typeof v === "number" && Number.isFinite(v),
  ran: (v) => typeof v === "number" && Number.isFinite(v),
  ms: (v) => typeof v === "number" && Number.isFinite(v),
};

export type Out = (line: string) => void;
export const stdout: Out = (line) => { process.stdout.write(line); };

export function logEvent(out: Out, event: string, fields: Record<string, unknown> = {}): void {
  const parts = [`event=${CODE.test(event) ? event : "redacted"}`];
  for (const [k, ok] of Object.entries(FIELDS)) {
    if (!(k in fields)) continue;
    const v = fields[k];
    parts.push(`${k}=${ok(v) ? String(v) : "redacted"}`);
  }
  out(parts.join(" ") + "\n");
}
