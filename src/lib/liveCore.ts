// P4 part E: a page loads once, and after that only looks again when something changed. No timers while idle.
//   open            → load once (or show the page's last data from memory at once, then ONE tiny change-number check)
//   tab shown again → ONE tiny change-number check; reload only if the number differs from the one the shown data was read under
//   Refresh button  → reload now
//   job running     → the page asks for a poll interval; null when nothing runs = no timer
// Pure: the change-number call, the tab-return signal and the timers are passed in (env), so a test can run ten minutes in a moment.
export type Entry<T = unknown> = { data: T; n: number | null };
export type Env = {
  /** The change number (one tiny read-only call). */
  changes: () => Promise<number>;
  /** Calls `cb` when the tab or window is shown again. Returns the way to stop listening. */
  onReturn: (cb: () => void) => () => void;
  setInterval: (cb: () => void, ms: number) => unknown;
  clearInterval: (h: unknown) => void;
};
export type LiveOpts<T> = { env: Env; cache: Map<string, Entry>; key: string; fetcher: () => Promise<T>; onData: (d: T) => void; onError: (e: unknown) => void; onBusy?: (busy: boolean) => void };

const CACHE_MAX = 60;
export function remember(cache: Map<string, Entry>, key: string, e: Entry): void {
  cache.delete(key);
  cache.set(key, e);
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
}

export function makeLive<T>(o: LiveOpts<T>) {
  let alive = false, seq = 0, running = 0, baseline: number | null = null, timer: unknown = null, polling: number | null = null, unsub: (() => void) | null = null;
  const busy = (b: boolean) => o.onBusy?.(b);

  /** Reads the data. `n` = a change number read BEFORE this load (so a write during the load shows up as one extra reload, never a missed one). */
  async function load(n?: number | null, readNumber = true): Promise<void> {
    const mine = ++seq;
    running++; busy(true);
    try {
      let base: number | null = n ?? null;
      if (n === undefined && readNumber) { try { base = await o.env.changes(); } catch { base = null; } } // no number = the next check reloads
      const d = await o.fetcher();
      if (!alive || mine !== seq) return;
      if (readNumber) baseline = base;
      remember(o.cache, o.key, { data: d, n: baseline });
      o.onData(d);
    } catch (e) {
      if (alive && mine === seq) o.onError(e);
    } finally { running--; if (running === 0) busy(false); }
  }

  /** The tab-return check: one tiny call; reload only when the number moved. Skipped while a load is already running. */
  async function check(): Promise<void> {
    if (!alive || running > 0) return;
    let n: number;
    try { n = await o.env.changes(); } catch { return; }
    if (!alive || running > 0) return;
    if (baseline === null || n !== baseline) await load(n);
  }

  function setPolling(ms: number | null): void {
    if (ms === polling) return;
    polling = ms;
    if (timer !== null) { o.env.clearInterval(timer); timer = null; }
    // A poll reads the data only (no change-number call): a job's progress is what is wanted.
    if (alive && ms && ms > 0) timer = o.env.setInterval(() => { void load(undefined, false); }, ms);
  }

  return {
    start(): void {
      alive = true;
      unsub = o.env.onReturn(() => { void check(); });
      const hit = o.cache.get(o.key);
      if (hit) { baseline = hit.n; o.onData(hit.data as T); void check(); } // F28: instantly from memory, then only the check
      else void load();
      if (polling && polling > 0 && timer === null) timer = o.env.setInterval(() => { void load(undefined, false); }, polling);
    },
    stop(): void { alive = false; unsub?.(); unsub = null; if (timer !== null) { o.env.clearInterval(timer); timer = null; } },
    reload: () => load(),
    check,
    setPolling,
  };
}

/** One change-number read shared by everything that asks within 1.5 s (a page and the menu badges open together). An older number is safe: it can only cause one extra reload. */
export function sharedChanges(read: () => Promise<number>, now: () => number = Date.now, reuseMs = 1500): () => Promise<number> {
  let inflight: Promise<number> | null = null, last: { n: number; at: number } | null = null;
  return () => {
    if (last && now() - last.at < reuseMs) return Promise.resolve(last.n);
    if (inflight) return inflight;
    inflight = read().then((n) => { last = { n, at: now() }; return n; }).finally(() => { inflight = null; });
    return inflight;
  };
}
