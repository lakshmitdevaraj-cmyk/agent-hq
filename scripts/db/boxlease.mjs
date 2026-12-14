// InstaBox "activity lease" for npm run test:box. The machine pauses itself 30 minutes after the last API call even with a suite
// running on it; a lease stops that pause without changing any InstaBox setting and expires by itself. It does NOT extend
// maxRunMinutes (120 on the free plan), so a run is not started with too little of that left.
// Source: https://instabox.sh/docs/idle-suspend.md. `request(method, path, body)` answers {status, text}.
export const TTL_SECONDS = 3600;
export const taskFor = (log) => log.replace(/\.log$/, "");
const path = (id, task) => `/v1/machines/${encodeURIComponent(id)}/activity-leases/${encodeURIComponent(task)}`;
const ok = (r) => r.status >= 200 && r.status < 300;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function minutesLeft(m, now) {
  if (!(m?.maxRunMinutes > 0) || !m.runStartedAt) return Infinity;
  return Math.floor(m.maxRunMinutes - (now - Date.parse(m.runStartedAt)) / 60000);
}

/** Takes the lease (which also wakes a paused machine), checks the run limit, then calls start(). */
export async function startWithLease({ request, id, task, needMinutes, start, now = Date.now, wait = sleep }) {
  let r = await request("PUT", path(id, task), { ttlSeconds: TTL_SECONDS });
  for (let i = 0; r.status === 409 && i < 3; i++) { await wait(10_000); r = await request("PUT", path(id, task), { ttlSeconds: TTL_SECONDS }); }
  if (!ok(r)) throw new Error(`InstaBox did not give the lease (${r.status}), so the box could pause mid-run: nothing was started.`);
  const list = await request("GET", "/v1/machines");
  const j = ok(list) ? JSON.parse(list.text) : [];
  const left = minutesLeft((Array.isArray(j) ? j : j.machines ?? j.items ?? []).find((m) => String(m.id) === String(id)), now());
  if (left < needMinutes) {
    await request("DELETE", path(id, task));
    throw new Error(`only ${left} minutes are left before InstaBox pauses the box at its run limit (${needMinutes} needed): nothing was started. Try again after the box has paused (30 idle minutes).`);
  }
  return start();
}

/** Releases the run's lease once its log has ended (a total line, or the 60-minute stop). */
export async function releaseIfDone({ request, id, log, text }) {
  if (!/^total \d+ min|run-suite: STOPPED/m.test(text)) return false;
  await request("DELETE", path(id, taskFor(log)));
  return true;
}
