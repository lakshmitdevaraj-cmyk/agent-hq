// P4 part A: the runner job list (table `runner_jobs`, migration 0027). Not `campaign_jobs` (a campaign's status row).
// The app adds a job, a runner (InstaBox, GitHub Actions or the Mac) takes it, writes progress and ends it. A job is taken by
// ONE runner only: the claim is a single update over a `for update skip locked` select, so two runners starting together
// never get the same row. Jobs hold ids only; `error` and `progress_note` are short codes (the table checks it too), so
// nothing a person wrote can reach a public log through them.
import { CampaignError } from "./campaigns.ts";
import type { Q } from "./leads.ts";

type Row = Record<string, unknown>;
export const RUNNERS = ["instabox", "github", "mac", "netlify"] as const;
export type Runner = (typeof RUNNERS)[number];
/** A running job whose heartbeat is older than this was left by a runner that died. */
export const STALE_MINUTES = 10;
export const MAX_ATTEMPTS = 5;
const MAX_PAYLOAD_CHARS = 20_000;
const CODE_RE = /^[a-z0-9_]{1,60}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const KEY_RE = /^[a-z0-9_]{1,40}$/;

const fail = (status: number, message: string, code?: string): never => { throw new CampaignError(status, message, code ? { code } : undefined); };

/** A payload may only hold ids, numbers, booleans and null (arrays and objects of them, 3 levels deep at most). */
export function assertIdsOnly(value: unknown, depth = 0): void {
  if (value === null || typeof value === "number" || typeof value === "boolean") return;
  if (typeof value === "string") { if (!ID_RE.test(value)) fail(400, "a job payload holds ids only (letters, digits, - and _)", "payload_not_ids"); return; }
  if (depth >= 3) return fail(400, "a job payload is nested too deep", "payload_not_ids");
  if (Array.isArray(value)) { for (const v of value) assertIdsOnly(v, depth + 1); return; }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Row)) { if (!KEY_RE.test(k)) fail(400, "a job payload key must be lower-case letters, digits and _", "payload_not_ids"); assertIdsOnly(v, depth + 1); }
    return;
  }
  fail(400, "a job payload holds ids only", "payload_not_ids");
}

const code = (v: unknown, what: string): string => { if (typeof v !== "string" || !CODE_RE.test(v)) return fail(400, `${what} must be a short code (lower-case letters, digits, _)`, "not_a_code"); return v; };

/** Paused jobs whose reset time has passed go back to queued. Called whenever any job is added or taken: no timer. */
async function wakePaused(q: Q): Promise<void> {
  await q`update runner_jobs set status = 'queued', paused_until = null, updated_at = now() where status = 'paused' and paused_until is not null and paused_until <= now()`;
}

export async function enqueue(q: Q, p: { kind: string; payload?: Row }): Promise<Row> {
  const kind = typeof p.kind === "string" && /^[a-z0-9_]{1,40}$/.test(p.kind) ? p.kind : fail(400, "kind must be lower-case letters, digits and _", "bad_kind");
  const payload = p.payload ?? {};
  assertIdsOnly(payload);
  if (JSON.stringify(payload).length > MAX_PAYLOAD_CHARS) fail(400, "a job payload is too big: split the job", "payload_too_big");
  await wakePaused(q);
  const [r] = await q`insert into runner_jobs (kind, payload) values (${kind}, ${q.json(payload as never)}) returning id, kind, status, attempts, created_at`;
  return r as Row;
}

/** Takes the oldest queued job (or one left by a dead runner). Returns it with its payload, or null when there is none. */
export async function claim(q: Q, p: { by: string; kinds?: string[]; id?: string }): Promise<Row | null> {
  const by = (RUNNERS as readonly string[]).includes(p.by) ? p.by : fail(400, "by must be instabox, github, mac or netlify", "bad_runner");
  const kinds = p.kinds ?? [];
  await wakePaused(q);
  // A dead runner's job that has already been tried too often is not tried again.
  await q`update runner_jobs set status = 'failed', error = 'too_many_attempts', finished_at = now(), updated_at = now()
          where status = 'running' and heartbeat_at < now() - make_interval(mins => ${STALE_MINUTES}) and attempts >= ${MAX_ATTEMPTS}`;
  const [r] = await q`update runner_jobs set status = 'running', taken_by = ${by}, attempts = attempts + 1, started_at = coalesce(started_at, now()),
      heartbeat_at = now(), updated_at = now(), error = null, state = state - 'netlify_continue'
    where id = (select id from runner_jobs
                where (status = 'queued' or (status = 'running' and heartbeat_at < now() - make_interval(mins => ${STALE_MINUTES})))
                  and (${kinds.length === 0} or kind = any(${kinds}::text[]))
                  and (${p.id ?? null}::uuid is null or id = ${p.id ?? null}::uuid)
                order by created_at for update skip locked limit 1)
    returning id, kind, payload, status, taken_by, attempts, started_at, heartbeat_at, state`;
  return (r as Row) ?? null;
}

export async function progress(q: Q, id: string, p: { done: number; total: number; note?: string | null }): Promise<void> {
  const done = Number.isInteger(p.done) && p.done >= 0 ? p.done : fail(400, "done must be a whole number", "bad_progress");
  const total = Number.isInteger(p.total) && p.total >= 0 ? p.total : fail(400, "total must be a whole number", "bad_progress");
  const note = p.note == null ? null : code(p.note, "progress note");
  await q`update runner_jobs set progress_done = ${done}, progress_total = ${total}, progress_note = ${note}, heartbeat_at = now(), updated_at = now() where id = ${id}`;
}

/**
 * A heartbeat with no other change. True while this runner still owns the job (same attempt, still running); false when another
 * runner took it over, so the caller stops. A job must be touched at least every 3 minutes (STALE_MINUTES is 10): a runner that
 * went quiet inside a long Apify or website call would otherwise be replaced, and the work (and Apify credit) done twice.
 */
export async function touch(q: Q, id: string, attempts: number): Promise<boolean> {
  const r = await q`update runner_jobs set heartbeat_at = now() where id = ${id} and status = 'running' and attempts = ${attempts} returning id`;
  return r.length === 1;
}

export async function finish(q: Q, id: string): Promise<void> {
  await q`update runner_jobs set status = 'done', finished_at = now(), updated_at = now(), error = null where id = ${id}`;
}

export async function fail_(q: Q, id: string, errorCode: string): Promise<void> {
  const c = code(errorCode, "error");
  await q`update runner_jobs set status = 'failed', error = ${c}, finished_at = now(), updated_at = now() where id = ${id}`;
}
export { fail_ as fail };

/** A job that has to wait (the Gemini daily limit): shown as paused, restarts by itself after `until`, or by Resume. */
export async function pause(q: Q, id: string, p: { until: Date; note: string }): Promise<void> {
  const note = code(p.note, "pause note");
  await q`update runner_jobs set status = 'paused', paused_until = ${p.until}, progress_note = ${note}, updated_at = now() where id = ${id}`;
}

/** The Resume button. Only a paused job can be resumed. */
export async function resume(q: Q, id: string): Promise<void> {
  // The wait for a runner starts again: InstaBox and GitHub get their turn before Netlify (item 14).
  const r = await q`update runner_jobs set status = 'queued', paused_until = null, updated_at = now(), wake_state = wake_state - 'github' - 'instabox',
      state = (state - 'netlify_continue') || jsonb_build_object('queued_at', now())
    where id = ${id} and status = 'paused' returning id`;
  if (r.length === 0) fail(409, "only a paused job can be resumed", "not_paused");
}

/** Where a long job is, kept for whoever takes it next (a browser check's Apify run). Ids and counts only. */
export async function saveState(q: Q, id: string, patch: Row): Promise<void> {
  await q`update runner_jobs set state = state || ${q.json(patch as never)}, updated_at = now() where id = ${id}`;
}

/** A job that stops before a time limit and carries on in a new run: queued again, and Netlify may take it at once. */
export async function requeue(q: Q, id: string): Promise<void> {
  await q`update runner_jobs set status = 'queued', state = state || '{"netlify_continue": true}'::jsonb, updated_at = now() where id = ${id} and status = 'running'`;
}

/** What a screen shows: no payload. */
export async function list(q: Q, p: { ids?: string[]; status?: string; limit?: number } = {}): Promise<Row[]> {
  const limit = Math.min(Math.max(Math.trunc(p.limit ?? 50), 1), 200);
  const ids = p.ids ?? [];
  const rows = await q`select id, kind, status, progress_done, progress_total, progress_note, taken_by, attempts, error, paused_until, wake_state,
      created_at, started_at, finished_at, updated_at
    from runner_jobs
    where (${ids.length === 0} or id = any(${ids}::uuid[])) and (${p.status ?? null}::text is null or status = ${p.status ?? null}::text)
    order by created_at desc limit ${limit}`;
  return rows as unknown as Row[];
}

/** The change number (migration 0028): one tiny read. */
export async function changeNumber(q: Q): Promise<number> {
  const [r] = await q`select change_number() as n`;
  return Number((r as Row).n);
}

/** "Daily" with no timer: whenever a runner starts, queue one screenshot cleanup if none was queued in the last 24 hours. Returns true when it queued one. */
export async function ensureDailyCleanup(q: Q): Promise<boolean> {
  const rows = await q`insert into runner_jobs (kind, payload)
    select 'screenshot_cleanup', '{}'::jsonb
    where not exists (select 1 from runner_jobs where kind = 'screenshot_cleanup' and created_at > now() - interval '24 hours')
    returning id`;
  return rows.length > 0;
}
