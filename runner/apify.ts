// P4 part C3: the runner's Apify client (browser check only). The token comes from the environment (APIFY_TOKEN: the runner's own
// secret; the runner never holds the master key). It is sent as a header, never in a URL, never stored, never printed.
// This file prints nothing: failures are thrown as short codes only (the runner stores the code, never a message).
export type Row = Record<string, unknown>;
export type Apify = {
  start: (input: Row) => Promise<{ runId: string }>;
  status: (runId: string) => Promise<{ status: string; datasetId: string | null }>;
  items: (datasetId: string) => Promise<Row[]>;
};
const ACTOR = "apify~playwright-scraper";
const code = (c: string) => Object.assign(new Error(c), { code: c });

export function realApify(env: Record<string, string | undefined> = process.env, doFetch: typeof fetch = fetch, opts: { onStart?: () => void } = {}): Apify {
  const token = () => { const t = env.APIFY_TOKEN; if (!t) throw code("apify_token_missing"); return t; };
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await doFetch(`https://api.apify.com/v2/${path}`, { ...init, headers: { ...(init.headers ?? {}), Authorization: `Bearer ${token()}`, "Content-Type": "application/json" } });
    if (r.status === 402) throw code("apify_no_credit");
    if (r.status === 401 || r.status === 403) throw code("apify_token_refused");
    if (!r.ok) throw code(`apify_http_${r.status}`);
    return r.json() as Promise<Row>;
  };
  return {
    async start(input) {
      const j = (await call(`acts/${ACTOR}/runs`, { method: "POST", body: JSON.stringify(input) })) as { data?: { id?: string } };
      try { opts.onStart?.(); } catch { /* counting never fails a run */ }
      if (!j.data?.id) throw code("apify_no_run_id");
      return { runId: j.data.id };
    },
    async status(runId) {
      const j = (await call(`actor-runs/${encodeURIComponent(runId)}`)) as { data?: { status?: string; defaultDatasetId?: string } };
      return { status: j.data?.status ?? "UNKNOWN", datasetId: j.data?.defaultDatasetId ?? null };
    },
    async items(datasetId) {
      const j = (await call(`datasets/${encodeURIComponent(datasetId)}/items?limit=600&clean=true`)) as unknown;
      return Array.isArray(j) ? (j as Row[]) : [];
    },
  };
}
