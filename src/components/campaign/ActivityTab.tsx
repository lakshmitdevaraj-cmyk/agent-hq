import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { call } from "@/lib/api";
import { timeAgo } from "@/lib/utils";
import { activityTypes, filterActivity } from "@/lib/activity";

type ActivityRow = { id: string; created_at: string; agent_id?: string | null; category?: string | null; summary: string; details?: unknown };
const PAGE = 100;

/** What has happened on this campaign, newest first. Loaded when the tab is first opened. */
export default function ActivityTab({ campaignId }: { campaignId: string }) {
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [drafts, setDrafts] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  async function load(before?: string) {
    setBusy(true);
    setErr(null);
    try {
      const r = await call<ActivityRow[]>("activity.list", { campaign_id: campaignId, limit: PAGE, ...(drafts ? { show_drafts: true } : {}), ...(before ? { before } : {}) });
      if (!alive.current) return;
      setRows((cur) => (before ? [...(cur ?? []), ...r] : r));
      setMore(r.length >= PAGE);
    } catch (e) {
      if (alive.current) setErr(e instanceof Error ? e.message : "Could not load the activity");
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  useEffect(() => { setRows(null); void load(); }, [campaignId, drafts]); // eslint-disable-line react-hooks/exhaustive-deps

  if (rows === null) return <p className="py-6 text-sm text-muted">{err ?? "Loading…"}</p>;
  const shown = filterActivity(rows, { q, type });
  return (
    <div>
      {err && <p className="mb-2 text-sm text-red">{err}</p>}
      {rows.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search this activity" aria-label="Search this activity"
            className="min-w-0 flex-1 rounded-lg border border-line bg-card px-3 py-1.5 text-sm text-fg placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60" />
          <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type"
            className="rounded-lg border border-line bg-card px-2 py-1.5 text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            <option value="">All types</option>
            {activityTypes(rows).map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
      )}
      <label className="mb-3 flex w-fit cursor-pointer items-center gap-2 text-sm text-fg2">
        <input type="checkbox" className="accent-primary h-4 w-4" checked={drafts} onChange={(e) => setDrafts(e.target.checked)} />Show drafting
      </label>
      {rows.length > 0 && shown.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">Nothing matches. {more ? "Older activity is not loaded yet: use Load older." : ""}</p>
      ) : rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">Nothing has happened on this campaign yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-card">
          {shown.map((r) => (
            <li key={r.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-3 py-2.5 text-sm">
              <span className="w-24 shrink-0 text-label text-muted" title={new Date(r.created_at).toLocaleString()}>{timeAgo(r.created_at)}</span>
              <span className="min-w-0 flex-1 break-words text-fg">{r.summary}</span>
            </li>
          ))}
        </ul>
      )}
      {more && (
        <div className="mt-3">
          <Button variant="secondary" loading={busy} onClick={() => void load(rows[rows.length - 1]?.created_at)}>Load older</Button>
        </div>
      )}
    </div>
  );
}
