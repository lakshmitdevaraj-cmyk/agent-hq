import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { call } from "@/lib/api";
import { timeAgo } from "@/lib/utils";

type ActivityRow = { id: string; created_at: string; agent_id?: string | null; category?: string | null; summary: string; details?: unknown };
const PAGE = 100;

/** What has happened on this campaign, newest first. Loaded when the tab is first opened. */
export default function ActivityTab({ campaignId }: { campaignId: string }) {
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  async function load(before?: string) {
    setBusy(true);
    setErr(null);
    try {
      const r = await call<ActivityRow[]>("activity.list", { campaign_id: campaignId, limit: PAGE, ...(before ? { before } : {}) });
      if (!alive.current) return;
      setRows((cur) => (before ? [...(cur ?? []), ...r] : r));
      setMore(r.length >= PAGE);
    } catch (e) {
      if (alive.current) setErr(e instanceof Error ? e.message : "Could not load the activity");
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  useEffect(() => { setRows(null); void load(); }, [campaignId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (rows === null) return <p className="py-6 text-sm text-muted">{err ?? "Loading…"}</p>;
  return (
    <div>
      {err && <p className="mb-2 text-sm text-red">{err}</p>}
      {rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">Nothing has happened on this campaign yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-card">
          {rows.map((r) => (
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
