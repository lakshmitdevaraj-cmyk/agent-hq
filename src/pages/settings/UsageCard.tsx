import { useCallback, useEffect, useState } from "react";
import GlassCard from "@/components/GlassCard";
import { Button, Input } from "@/components/ui";
import { call } from "@/lib/api";
import { cn, formatDay } from "@/lib/utils";

// P4 part F4 (F29): what we use of each outside service. Counted by this app, so it can be a little behind the service's own page.
type Row = {
  key: string; label: string; unit: string; period: "day" | "month"; source: "counted" | "site";
  used: number | null; limit: number | null; limit_is_default: boolean; percent: number | null; level: "ok" | "amber" | "red" | "unknown";
  resets_on: string; resets_note: string; url: string; link_text: string | null; note: string;
};
const BAR = { ok: "bg-success", amber: "bg-amber", red: "bg-danger", unknown: "bg-line" } as const;
const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong. Try again.");

export default function UsageCard() {
  const [data, setData] = useState<{ rows: Row[]; note: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ key: string; limit: string } | null>(null);
  const load = useCallback(() => { call<{ rows: Row[]; note: string }>("outreach.usage.read").then((d) => { setData(d); setErr(null); }).catch((e) => setErr(errText(e))); }, []);
  useEffect(load, [load]);
  const save = async () => {
    if (!edit) return;
    const n = edit.limit.trim() === "" ? null : Number(edit.limit);
    try { await call("outreach.usage.set_limit", { service: edit.key, limit: n }); setEdit(null); load(); } catch (e) { setErr(errText(e)); }
  };
  return (
    <GlassCard className="mb-6">
      <h2 className="text-base font-semibold mb-1">Usage and limits</h2>
      <p className="text-xs text-muted mb-3">{data?.note ?? "Counted by this app."}</p>
      {err && <p role="alert" className="text-sm text-danger mb-2 break-words">{err}</p>}
      <ul className="grid gap-3">
        {(data?.rows ?? []).map((r) => (
          <li key={r.key} data-testid={`usage-${r.key}`} className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-medium">{r.label}</span>
              <span className="text-sm text-fg2">
                {r.used != null ? `${r.used.toLocaleString()} / ${r.limit != null ? r.limit.toLocaleString() : "no limit set"} ${r.unit}` : r.limit != null ? `Limit ${r.limit.toLocaleString()} ${r.unit}` : r.unit}
                {r.limit_is_default && r.limit != null && <span className="text-muted"> (default)</span>}
              </span>
            </div>
            {r.percent != null && (
              <div className="h-2 rounded bg-line/40 mt-1 overflow-hidden" role="progressbar" aria-valuenow={Math.min(100, r.percent)} aria-valuemin={0} aria-valuemax={100} aria-label={`${r.label} used`}>
                <div className={cn("h-full", BAR[r.level])} style={{ width: `${Math.min(100, r.percent)}%` }} />
              </div>
            )}
            <div className="flex flex-wrap items-center gap-x-3 text-xs text-muted mt-1">
              <span>Resets {formatDay(r.resets_on)}. {r.resets_note}</span>
              {r.link_text && <a className="text-primary underline" href={r.url} target="_blank" rel="noreferrer">{r.link_text}</a>}
              {edit?.key === r.key ? (
                <span className="flex items-end gap-2">
                  <span className="w-28"><Input label="Limit" type="number" min={0} value={edit.limit} onChange={(e) => setEdit({ key: r.key, limit: e.target.value })} /></span>
                  <Button onClick={save}>Save</Button><Button onClick={() => setEdit(null)}>Cancel</Button>
                </span>
              ) : <button className="text-primary underline" onClick={() => setEdit({ key: r.key, limit: r.limit != null ? String(r.limit) : "" })}>Set limit</button>}
            </div>
          </li>
        ))}
      </ul>
    </GlassCard>
  );
}
