import { resumeAs, startAiJob } from "@/lib/runnerJobs";
const API_KEY_STORAGE = "agent_hq_api_key";

export function getApiKey(): string | null {
  return localStorage.getItem(API_KEY_STORAGE);
}

export function setApiKey(key: string) {
  localStorage.setItem(API_KEY_STORAGE, key);
}

export function clearApiKey() {
  localStorage.removeItem(API_KEY_STORAGE);
}

/** Error from /api/command. `code` and `retryAfter` come from structured failures (e.g. Gemini rate limits). */
export class ApiError extends Error {
  status: number;
  code?: string;
  retryAfter?: number;
  constructor(message: string, status: number, code?: string, retryAfter?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Tell the app shell to show the "paste your API key" screen. */
export const SIGNIN_EVENT = "shiftforge:signin-required";

/** The one refusal that means "this app's key": other 401s belong to the screen that asked. */
const KEY_REFUSED = "Invalid or missing X-API-Key";

// While the "paste your key" step is open, every call waits here: nothing is sent and nothing fails.
let waiting: { promise: Promise<void>; release: () => void } | null = null;

export function signInNeeded(): boolean {
  return waiting !== null;
}

function waitForKey(): Promise<void> {
  if (!waiting) {
    let release!: () => void;
    const promise = new Promise<void>((r) => (release = r));
    waiting = { promise, release };
    window.dispatchEvent(new Event(SIGNIN_EVENT));
  }
  return waiting.promise;
}

/** Save a key that has been checked, and let the waiting calls go. */
export function acceptKey(key: string) {
  setApiKey(key);
  const w = waiting;
  waiting = null;
  w?.release();
}

/** Does the server accept this key? Nothing is saved, and no other call is let through. */
export async function verifyKey(key: string): Promise<boolean> {
  const res = await fetch("/api/command", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": key },
    body: JSON.stringify({ action: "config.status", params: {} }),
  });
  return res.ok;
}

type Reply = { ok?: boolean; data?: unknown; error?: string; code?: string; retry_after?: number };

async function send(action: string, params: Record<string, unknown>, key: string | null) {
  const res = await fetch("/api/command", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { "X-API-Key": key } : {}),
    },
    body: JSON.stringify({ action, params }),
  });

  const text = await res.text();
  if (!text) {
    throw new Error(
      `Empty response from /api/command (status ${res.status}). ` +
        `If running locally with 'vite' only, functions are not served — ` +
        `use your deployed site or run 'netlify dev'.`,
    );
  }

  let parsed: Reply;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(
      `Non-JSON response (status ${res.status}): ${text.slice(0, 200)}`,
    );
  }
  return { res, parsed };
}

function failure(status: number, parsed: Reply): ApiError {
  return new ApiError(parsed.error || `Request failed: ${status}`, status, parsed.code, parsed.retry_after);
}

// Bootstrap promise kept in-module so concurrent calls don't each
// fire their own auth.bootstrap on a fresh browser.
let bootstrapInFlight: Promise<void> | null = null;

/** First run only: claim the new workspace's key, or learn that the owner has to paste it. */
function bootstrap(): Promise<void> {
  bootstrapInFlight ??= (async () => {
    try {
      const { res, parsed } = await send("auth.bootstrap", {}, null);
      const key = (parsed.data as { api_key?: string } | undefined)?.api_key;
      if (key) setApiKey(key);
      // The workspace already has a key: this browser has to be given it by the owner.
      else if (parsed.code === "signin_required") void waitForKey();
      else throw failure(res.status, parsed);
    } finally {
      // Clear so subsequent calls after failure can retry.
      bootstrapInFlight = null;
    }
  })();
  return bootstrapInFlight;
}

/** The key to send with. Waits while the key step is open; a screen call never leaves without one. */
async function ensureApiKey(): Promise<string> {
  for (;;) {
    if (waiting) await waiting.promise;
    const key = getApiKey();
    if (key) return key;
    await bootstrap();
  }
}

export async function call<T = unknown>(
  action: string,
  params: Record<string, unknown> = {},
): Promise<T> {
  // auth.bootstrap is the one call that doesn't need a key — and we skip
  // ensureApiKey on it to avoid infinite recursion.
  const isBootstrap = action === "auth.bootstrap";
  for (;;) {
    const key = isBootstrap ? getApiKey() : await ensureApiKey();
    const { res, parsed } = await send(action, params, key);
    if (!isBootstrap && res.status === 401 && parsed.error === KEY_REFUSED) {
      // Refused before anything ran, so sending it again with the right key is safe.
      if (getApiKey() === key) await waitForKey();
      continue;
    }
    if (!res.ok || parsed.ok === false) throw failure(res.status, parsed);
    return parsed.data as T;
  }
}

/**
 * Start a long task in the background function (no gateway time limit). It answers 202
 * immediately and writes its progress/result to the store; callers then poll via `call`.
 */
export async function callBackground(task: "draft" | "preview" | "browsercheck" | "review" | "social" | "social_batch", params: Record<string, unknown>): Promise<void> {
  for (;;) {
    const key = await ensureApiKey();
    const res = await fetch("/.netlify/functions/ai-background", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": key },
      body: JSON.stringify({ task, params }),
    });
    if (res.status === 401) {
      if (getApiKey() === key) await waitForKey();
      continue;
    }
    if (res.status !== 202 && !res.ok) {
      throw new ApiError(`Could not start the background task (status ${res.status})`, res.status);
    }
    return;
  }
}

/** Continue a job that paused on Gemini's daily limit. `force` = the "Resume now" button; otherwise only when the reset time has passed. */
export async function resumeJob(campaignId: string, force = false): Promise<void> {
  const r = await call<{ task: "draft" | "review" | "social"; params: Record<string, unknown> }>("outreach.job.resume", { campaign_id: campaignId, force });
  const job = resumeAs(r.task, r.params);
  if (job) await startAiJob((action, p) => call(action, p), job[0], job[1]);
  else await callBackground(r.task, r.params);
}

/** Dashboard-open resume: paused jobs whose reset time has passed continue by themselves (no scheduled function, so no idle Netlify cost). */
export async function resumeDueJobs(): Promise<number> {
  const r = await call<{ due: Array<{ campaign_id: string }> }>("outreach.job.resume_due", {});
  let n = 0;
  for (const d of r.due) {
    try { await resumeJob(d.campaign_id, false); n++; } catch { /* someone else resumed it */ }
  }
  return n;
}
