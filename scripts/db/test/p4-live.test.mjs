// P4 part E: no idle refreshing, on a fake clock. An idle page makes 0 calls in 10 minutes; coming back to the tab makes ONE tiny call and
// no reload when nothing changed; a change elsewhere reloads; a running job polls and then stops; a page seen before shows from memory at once.
import { describe, test, before } from "node:test";
import assert from "node:assert/strict";
let L;
before(async () => { L = await import("../../../src/lib/liveCore.ts"); });

/** A fake world: a clock with intervals, a change number, a counter of every call. */
function world() {
  const w = { now: 0, n: 1, calls: { changes: 0, load: 0 }, timers: new Map(), id: 0, returns: new Set(), data: 1, cache: new Map(), shown: [], errors: [] };
  w.env = {
    changes: async () => { w.calls.changes++; return w.n; },
    onReturn: (cb) => { w.returns.add(cb); return () => w.returns.delete(cb); },
    setInterval: (cb, ms) => { const id = ++w.id; w.timers.set(id, { cb, ms, at: w.now + ms }); return id; },
    clearInterval: (id) => w.timers.delete(id),
  };
  w.fetcher = async () => { w.calls.load++; return w.data; };
  w.advance = async (ms) => { const end = w.now + ms; for (;;) { const due = [...w.timers.values()].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0]; if (!due) break; w.now = due.at; due.at += due.ms; due.cb(); await tick(); } w.now = end; };
  w.back = async () => { for (const cb of [...w.returns]) cb(); await tick(); };
  w.live = (key = "page") => L.makeLive({ env: w.env, cache: w.cache, key, fetcher: w.fetcher, onData: (d) => w.shown.push(d), onError: (e) => w.errors.push(e) });
  return w;
}
const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };

describe("no idle refreshing", () => {
  test("opening loads once; then an idle page makes 0 calls in 10 minutes", async () => {
    const w = world(); const live = w.live(); live.start(); await tick();
    assert.deepEqual(w.calls, { changes: 1, load: 1 }, "open = one change-number read and one load");
    assert.deepEqual(w.shown, [1]);
    const before = { ...w.calls };
    await w.advance(10 * 60_000);
    assert.deepEqual(w.calls, before, "0 calls while idle");
    assert.equal(w.timers.size, 0, "no timer at all");
  });
  test("returning to the tab with nothing changed: ONE tiny call, no reload", async () => {
    const w = world(); const live = w.live(); live.start(); await tick();
    const before = { ...w.calls };
    await w.back();
    assert.equal(w.calls.changes - before.changes, 1);
    assert.equal(w.calls.load - before.load, 0);
    assert.deepEqual(w.shown, [1]);
  });
  test("a change elsewhere: coming back reloads by itself, once; a second return with no further change does not", async () => {
    const w = world(); const live = w.live(); live.start(); await tick();
    w.n = 2; w.data = 2;
    await w.back();
    assert.deepEqual(w.shown, [1, 2]);
    assert.equal(w.calls.load, 2);
    await w.back();
    assert.equal(w.calls.load, 2, "the number now matches");
  });
  test("two return signals at once (visibility + focus) reload once", async () => {
    const w = world(); const live = w.live(); live.start(); await tick();
    w.n = 2; w.data = 2;
    const a = w.back(), b = w.back(); await Promise.all([a, b]); await tick();
    assert.equal(w.calls.load, 2);
  });
  test("a running job polls (and only then), and stops when it is done", async () => {
    const w = world(); const live = w.live(); live.start(); await tick();
    const base = w.calls.load;
    live.setPolling(10_000);
    await w.advance(35_000);
    assert.equal(w.calls.load - base, 3, "three polls in 35 s");
    assert.equal(w.calls.changes, 1, "a poll reads the data, not the change number");
    live.setPolling(null);
    const after = { ...w.calls };
    await w.advance(10 * 60_000);
    assert.deepEqual(w.calls, after, "no calls once the job is done");
    assert.equal(w.timers.size, 0);
  });
  test("F28: a page seen before shows from memory at once, then does only the check; a change number that moved reloads", async () => {
    const w = world(); const first = w.live(); first.start(); await tick(); first.stop();
    const before = { ...w.calls };
    const second = w.live(); second.start();
    assert.deepEqual(w.shown, [1, 1], "shown from memory in the same tick, before any call returns");
    await tick();
    assert.equal(w.calls.changes - before.changes, 1);
    assert.equal(w.calls.load - before.load, 0, "nothing changed: no reload");
    second.stop();
    w.n = 5; w.data = 9;
    const third = w.live(); third.start(); await tick();
    assert.equal(w.shown.at(-1), 9);
    assert.equal(w.calls.load - before.load, 1, "changed: one reload");
  });
  test("Refresh reloads now; a leaving page stops listening; a failed change check leaves the page alone", async () => {
    const w = world(); const live = w.live(); live.start(); await tick();
    w.data = 3; await live.reload();
    assert.deepEqual(w.shown, [1, 3]);
    w.env.changes = async () => { throw new Error("offline"); };
    await w.back();
    assert.equal(w.shown.length, 2, "no change known = no reload");
    live.stop();
    assert.equal(w.returns.size, 0);
  });
  test("the cache keeps at most 60 pages", () => {
    const cache = new Map();
    for (let i = 0; i < 80; i++) L.remember(cache, `k${i}`, { data: i, n: 1 });
    assert.equal(cache.size, 60);
    assert.ok(cache.has("k79") && !cache.has("k0"));
  });
  test("one change-number read is shared by everything asking within 1.5 s", async () => {
    let reads = 0, t = 0;
    const get = L.sharedChanges(async () => { reads++; return 7; }, () => t);
    const [a, b] = await Promise.all([get(), get()]);
    assert.deepEqual([a, b, reads], [7, 7, 1]);
    t = 1000; await get(); assert.equal(reads, 1, "reused");
    t = 2000; await get(); assert.equal(reads, 2, "read again");
  });
});
