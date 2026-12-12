import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "@/lib/api";
import { makeLive, remember, sharedChanges, type Entry } from "@/lib/liveCore";

// Every page's data goes through here (F5, F6, F28): load once, instant from memory on return, one tiny check when the tab is shown again.
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<unknown>>(); // two parts of a page asking for the same data at the same moment make one call
// Only data that several components of one page read (not a page's own list: an explicit reload after her action must never get an older answer).
const SHARED = new Set(['settings', 'menu']);
function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const have = inflight.get(key) as Promise<T> | undefined;
  if (have) return have;
  const p = fn().finally(() => { inflight.delete(key); });
  inflight.set(key, p);
  return p;
}
const changes = sharedChanges(async () => (await call<{ n: number }>("outreach.changes")).n);
const env = {
  changes,
  onReturn(cb: () => void) {
    const vis = () => { if (!document.hidden) cb(); };
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("focus", cb);
    return () => { document.removeEventListener("visibilitychange", vis); window.removeEventListener("focus", cb); };
  },
  setInterval: (cb: () => void, ms: number) => window.setInterval(() => { if (!document.hidden) cb(); }, ms),
  clearInterval: (h: unknown) => window.clearInterval(h as number),
};

export type Live<T> = { data: T | undefined; error: string | null; loading: boolean; reload: () => Promise<void>; check: () => Promise<void>; setData: (u: T | undefined | ((p: T | undefined) => T | undefined)) => void };

/**
 * `key` names the data (include every filter in it). `fetcher` reads it. `pollMs` is set ONLY while a job runs (null = no timer at all).
 * `setData` is for a page that already has the answer to the user's own action (no re-read).
 */
export function useLive<T>(key: string, fetcher: () => Promise<T>, pollMs: number | null = null): Live<T> {
  const [data, setDataState] = useState<T | undefined>(() => cache.get(key)?.data as T | undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(() => !cache.has(key));
  const ref = useRef(fetcher); ref.current = fetcher;
  const live = useRef<ReturnType<typeof makeLive<T>> | null>(null);
  const pollRef = useRef(pollMs); pollRef.current = pollMs;
  useEffect(() => {
    const cached = cache.get(key);
    setDataState(cached?.data as T | undefined);
    setLoading(!cached);
    const l = makeLive<T>({
      env, cache, key, fetcher: () => (SHARED.has(key) ? once(key, () => ref.current()) : ref.current()),
      onData: (d) => { setDataState(d); setError(null); setLoading(false); },
      onError: (e) => { setError(e instanceof Error ? e.message : "Failed to load"); setLoading(false); },
    });
    live.current = l;
    l.setPolling(pollRef.current);
    l.start();
    return () => { l.stop(); live.current = null; };
  }, [key]);
  useEffect(() => { live.current?.setPolling(pollMs); }, [pollMs]);
  const setData = useCallback((u: T | undefined | ((p: T | undefined) => T | undefined)) => {
    setDataState((prev) => {
      const next = typeof u === "function" ? (u as (p: T | undefined) => T | undefined)(prev) : u;
      if (next !== undefined) remember(cache, key, { data: next, n: cache.get(key)?.n ?? null });
      return next;
    });
  }, [key]);
  const reload = useCallback(async () => { await live.current?.reload(); }, []);
  const check = useCallback(async () => { await live.current?.check(); }, []);
  return { data, error, loading, reload, check, setData };
}
