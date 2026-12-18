import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import GlassCard from "@/components/GlassCard";
import UsageCard from "./UsageCard";
import { Button, Input, PageHeader, SearchBox, Select, makeLatest } from "@/components/ui";
import { call } from "@/lib/api";
import { cn, timeAgo } from "@/lib/utils";
import { EMPTY_FILTERS, TYPE_OPTIONS, cleanupLine, emptyText, hasFilters, historyRequest, oldest, presetRange, type Filters, type LastCleanup, type Preset } from "@/lib/history";

type Entry = { id: string; category: string; summary: string; created_at: string };

const PAGE = 50;
const CATEGORY_STYLE: Record<string, string> = {
  outreach: "text-primary border-primary/40",
  task: "text-primary border-primary/40",
  research: "text-primary border-primary/40",
  email: "text-accent border-accent/40",
  content: "text-amber border-amber/40",
  decision: "text-success border-success/40",
  error: "text-danger border-danger/40",
  system: "text-fg2 border-line",
};

const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong. Try again.");
const today = () => new Date().toISOString().slice(0, 10);

export default function History() {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [rows, setRows] = useState<Entry[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [campaigns, setCampaigns] = useState<Array<{ id: string; name: string }>>([]);
  const [cleanup, setCleanup] = useState<LastCleanup | undefined>(undefined);
  const latest = useMemo(() => makeLatest(), []);
  const seq = useRef(0);

  // A new filter replaces the list; "Load more" adds to it. A slow old answer never replaces a newer one.
  const fetchPage = useCallback(async (f: Filters, before: string | null) => {
    const isLatest = latest();
    setLoading(true);
    try {
      const list = await call<Entry[]>("activity.list", historyRequest(f, before, PAGE));
      if (!isLatest()) return;
      const got = Array.isArray(list) ? list : [];
      setRows((prev) => (before ? [...prev, ...got] : got));
      setMore(got.length === PAGE);
      setErr(null);
    } catch (e) {
      if (isLatest()) setErr(errText(e));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [latest]);

  useEffect(() => { seq.current += 1; void fetchPage(filters, null); }, [filters, fetchPage]);

  useEffect(() => {
    call<Array<{ id: string; name: string }>>("outreach.campaign.list").then((l) => setCampaigns(Array.isArray(l) ? l : [])).catch(() => { /* the filter just stays empty */ });
    call<{ last: LastCleanup }>("outreach.cleanup.last").then((r) => setCleanup(r.last ?? null)).catch(() => { /* the line is left out */ });
  }, []);

  const set = (patch: Partial<Filters>) => setFilters((f) => ({ ...f, ...patch }));
  const preset = (p: Preset) => set(presetRange(p, today()));

  return (
    <>
      <PageHeader title="History" subtitle="What happened, newest first." />
      <UsageCard />
      {cleanup !== undefined && <p className="text-xs text-muted mb-3 break-words">{cleanupLine(cleanup)}</p>}

      <div className="grid gap-3 mb-3 sm:grid-cols-2 lg:grid-cols-[10rem_12rem_minmax(0,1fr)]">
        <Select label="Type" value={filters.category} onChange={(e) => set({ category: e.target.value })} options={TYPE_OPTIONS} />
        <Select label="Campaign" value={filters.campaign_id} onChange={(e) => set({ campaign_id: e.target.value })}
          options={[{ value: "", label: "All campaigns" }, ...campaigns.map((c) => ({ value: c.id, label: c.name }))]} />
        <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-2 lg:col-span-1">
          <span className="text-label font-medium text-fg2">Search</span>
          <SearchBox value={filters.search} onSearch={(q) => set({ search: q })} placeholder="Search the History" aria-label="Search the History" />
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <div className="w-40"><Input label="From" type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set({ from: e.target.value })} /></div>
        <div className="w-40"><Input label="To" type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => set({ to: e.target.value })} /></div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => preset("7d")}>Last 7 days</Button>
          <Button onClick={() => preset("30d")}>Last 30 days</Button>
          <Button onClick={() => preset("all")}>All time</Button>
        </div>
        <label className="flex h-9 cursor-pointer items-center gap-2 text-sm text-fg2">
          <input type="checkbox" className="accent-primary h-4 w-4" checked={filters.show_reads === true} onChange={(e) => set({ show_reads: e.target.checked })} />Show connector reads
        </label>
        <label className="flex h-9 cursor-pointer items-center gap-2 text-sm text-fg2">
          <input type="checkbox" className="accent-primary h-4 w-4" checked={filters.show_drafts === true} onChange={(e) => set({ show_drafts: e.target.checked })} />Show drafting
        </label>
      </div>

      {err && <p role="alert" className="text-sm text-red-300 mb-3 break-words">{err}</p>}

      <GlassCard className="p-0">
        {rows.length === 0 ? (
          <p className="px-6 py-8 text-center text-sm text-muted">{loading ? "Loading..." : emptyText(filters)}</p>
        ) : (
          <div className="divide-y divide-line">
            {rows.map((e) => (
              <div key={e.id} className="flex items-start gap-4 px-4 sm:px-6 py-3">
                <span className={cn("px-2.5 py-0.5 rounded-full border text-label font-display shrink-0 mt-0.5", CATEGORY_STYLE[e.category] ?? CATEGORY_STYLE.system)}>{e.category}</span>
                <p className="flex-1 min-w-0 text-sm text-fg break-words">{e.summary}</p>
                <span className="text-xs text-muted font-mono shrink-0" title={new Date(e.created_at).toLocaleString()}>{timeAgo(e.created_at)}</span>
              </div>
            ))}
          </div>
        )}
      </GlassCard>

      {more && (
        <div className="mt-4 flex justify-center">
          <Button loading={loading} onClick={() => void fetchPage(filters, oldest(rows))}>Load more</Button>
        </div>
      )}
      {hasFilters(filters) && rows.length > 0 && <p className="mt-3 text-xs text-muted">Showing the entries that match the filters.</p>}
    </>
  );
}
