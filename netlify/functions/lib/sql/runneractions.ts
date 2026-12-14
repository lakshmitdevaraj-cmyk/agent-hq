// P4 part B: the job actions (command.ts, DATA_BACKEND=sql only). Every one needs the normal sign-in (the handler's key check, 401),
// and a key's scope (lib/sql/access.ts): enqueue is "send" (it wakes a runner and can spend), jobs and resume are "drafts".
//   outreach.runner.enqueue {kind, payload}  adds a job (known kinds, ids-only payload), wakes a runner, never the same job twice
//   outreach.runner.jobs    {ids}            progress of those jobs; also sends the GitHub backup for a job still queued after 2 minutes
//   outreach.runner.resume  {id}             the Resume button of a paused job
import { CampaignError } from "./campaigns.ts";
import type { Q } from "./leads.ts";
import { changeNumber, enqueue, list, resume } from "./runnerjobs.ts";
import { RULES_VERSION } from "../messagerules.ts";
import { callFunction, startRunner, watchJobs, type WakeDeps } from "../runnerwake.ts";
import { cycleOf, SERVICES, usageRows, type Counts, type Limits, type Reads } from "../usageview.ts";
import { usageDay } from "../usage.ts";

type Row = Record<string, unknown>;
export type RunnerAction = "outreach.runner.enqueue" | "outreach.runner.jobs" | "outreach.runner.resume" | "outreach.emails.recheck_status" | "outreach.changes" | "outreach.usage.read" | "outreach.usage.set_limit";
export const RUNNER_ACTIONS: RunnerAction[] = ["outreach.runner.enqueue", "outreach.runner.jobs", "outreach.runner.resume", "outreach.emails.recheck_status", "outreach.changes", "outreach.usage.read", "outreach.usage.set_limit"];
/** The kinds a runner can do (runner/kinds.ts). A new kind is added in both places. */
export const RUNNER_KINDS = ["ping", "site_check_campaign", "recheck_drafts", "browser_check", "screenshot_cleanup", "write_email", "write_reply", "write_social", "review_drafts", "lead_import"];
export const MAX_WAITING_JOBS = 50;
const MAX_IDS = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** How long the app waits for the InstaBox call before answering; the GitHub backup covers a lost wake. */
const WAKE_WAIT_MS = 8000;

const fail = (status: number, message: string, code?: string): never => { throw new CampaignError(status, message, code ? { code } : undefined); };

/** Apify's own numbers: one free GET (the token in a header, never in the URL). Any failure or odd answer is null: the card then shows our own run count. */
async function readApify(q: Q, f: typeof fetch): Promise<Reads["apify"] | null> {
  try {
    const [k] = await q`select data->>'key' as key from service_config where service = 'apify'`;
    if (!k?.key) return null;
    const r = await f("https://api.apify.com/v2/users/me/limits", { method: "GET", headers: { Authorization: `Bearer ${k.key}` }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const d = ((await r.json()) as { data?: { limits?: { maxMonthlyUsageUsd?: unknown }; current?: { monthlyUsageUsd?: unknown }; monthlyUsageCycle?: { endAt?: unknown } } })?.data;
    const used = d?.current?.monthlyUsageUsd, cap = d?.limits?.maxMonthlyUsageUsd;
    if (typeof used !== "number" || !Number.isFinite(used)) return null;
    // endAt is the last millisecond of the cycle (23:59:59.999 on the 23rd): the reset day is the next day, the 24th.
    const endMs = typeof d?.monthlyUsageCycle?.endAt === "string" ? Date.parse(d.monthlyUsageCycle.endAt) : NaN;
    const end = Number.isFinite(endMs) ? new Date(endMs + 1000).toISOString().slice(0, 10) : null;
    return { used: Math.round(used * 100) / 100, limit: typeof cap === "number" && cap > 0 ? cap : null, unit: "USD this month", ends_on: end };
  } catch { return null; }
}

/** A runner for a job now waiting: InstaBox, plus the watcher that brings in GitHub and then Netlify with no page open. */
async function wakeFor(q: Q, id: string, deps: WakeDeps): Promise<unknown> {
  await callFunction("runner-watch-background", id, deps);
  // Do not wait long for InstaBox (it may be waking a paused machine); the watcher covers a lost wake.
  return Promise.race([startRunner(q, id, deps), new Promise<{ pending: true }>((r) => setTimeout(() => r({ pending: true }), WAKE_WAIT_MS))]);
}

export async function runRunnerAction(q: Q, action: RunnerAction, p: Row, deps: WakeDeps & { now?: () => Date } = {}): Promise<unknown> {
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
      return { job, wake: await wakeFor(q, job.id as string, deps) };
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
    // P4 part F4 (F29): the usage and limits card. Read only, from our own counts (migration 0032) and the limits in Settings; no outside call.
    case "outreach.usage.read": {
      const now = deps.now?.() ?? new Date();
      const [st] = await q`select data->'usage_limits' as l from outreach_settings where key = 'settings'`;
      const limits = ((typeof st?.l === "string" ? JSON.parse(st.l) : st?.l) ?? {}) as Limits;
      const rows = await q`select service, day::text as day, sum(calls)::int as calls, sum(bytes)::bigint as bytes from usage_counts where day >= (${usageDay("gemini", now)}::date - 70) group by 1, 2`;
      const counts: Counts = {};
      for (const def of SERVICES) {
        const src = def.countsAs ?? def.key;
        const today = usageDay(src, now), start = cycleOf(today, Number(limits[def.key]?.billing_day ?? limits[src]?.billing_day) || 1).start;
        const mine = rows.filter((r) => r.service === src);
        counts[src] = {
          today: mine.filter((r) => r.day === today).reduce((x, r) => x + Number(r.calls), 0),
          month: mine.filter((r) => (r.day as string) >= start && (r.day as string) <= today).reduce((x, r) => x + Number(r.calls), 0),
          bytes_today: mine.filter((r) => r.day === today).reduce((x, r) => x + Number(r.bytes), 0),
        };
      }
      const apify = await readApify(q, deps.fetch ?? fetch);
      return { rows: usageRows(counts, limits, now, SERVICES, apify ? { apify } : {}), note: "Counted by this app, so it can be a little behind the service's own page. Bytes are approximate." };
    }
    case "outreach.usage.set_limit": {
      const service = typeof p.service === "string" ? p.service : "";
      if (!SERVICES.some((d) => d.key === service)) return fail(400, "unknown service", "unknown_service");
      const patch: Row = {};
      if ("limit" in p) {
        if (p.limit === null) patch.limit = null;
        else if (typeof p.limit === "number" && Number.isFinite(p.limit) && p.limit >= 0) patch.limit = Math.round(p.limit);
        else return fail(400, "limit must be a number of 0 or more, or null to clear it", "bad_limit");
      }
      if ("billing_day" in p) {
        if (p.billing_day === null) patch.billing_day = null;
        else if (typeof p.billing_day === "number" && Number.isInteger(p.billing_day) && p.billing_day >= 1 && p.billing_day <= 28) patch.billing_day = p.billing_day;
        else return fail(400, "billing_day must be 1 to 28", "bad_billing_day");
      }
      if (!Object.keys(patch).length) return fail(400, "limit or billing_day required", "nothing_to_set");
      const [cur] = await q`select data->'usage_limits' as l from outreach_settings where key = 'settings' for update`;
      const all = ((typeof cur?.l === "string" ? JSON.parse(cur.l) : cur?.l) ?? {}) as Limits;
      const next = { ...all, [service]: { ...(all[service] ?? {}), ...patch } };
      await q`insert into outreach_settings (key, data) values ('settings', ${q.json({ usage_limits: next } as never)})
              on conflict (key) do update set data = jsonb_set(coalesce(outreach_settings.data, '{}'::jsonb), '{usage_limits}', ${q.json(next as never)})`;
      return { saved: true };
    }
    case "outreach.changes": return { n: await changeNumber(q) }; // read only: the number a returning tab compares (migration 0028/0031)
    case "outreach.runner.resume": {
      const id = typeof p.id === "string" && UUID.test(p.id) ? p.id : fail(400, "id must be a job id", "bad_ids");
      await resume(q, id);
      await wakeFor(q, id, deps);
      return { job: (await list(q, { ids: [id] }))[0] };
    }
  }
}
