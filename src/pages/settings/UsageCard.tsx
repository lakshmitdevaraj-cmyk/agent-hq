import { useCallback, useEffect, useState } from "react";
import GlassCard from "@/components/GlassCard";
import { Button, Input } from "@/components/ui";
import { call } from "@/lib/api";
import { cn, formatDay } from "@/lib/utils";

// P4 part F4 (F29): what we use of each outside service. Counted by this app, so it can be a little behind the service's own page.
type Row = {
  key: string; label: string; unit: string; period: "day" | "month"; source: "counted" | "site";
  used: number | null; limit: number | null; limit_is_default: boolean; percent: number | null; level: "ok" | "amber" | "red" | "unknown";
  resets_on: string; resets_note: string; url: string; link_text: string | null; note: string; billing_day: number | null;
};
const BAR = { ok: "bg-success", amber: "bg-amber", red: "bg-danger", unknown: "bg-line" } as const;
const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : "Something went wrong. Try again.");

export default function UsageCard() {
  const [data, setData] = useState<{ rows: Row[]; note: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ key: string; limit: string; day: string } | null>(null);
  const load = useCallback(() => { call<{ rows: Row[]; note: string }>("outreach.usage.read").then((d) => { setData(d); setErr(null); }).catch((e) => setErr(errText(e))); }, []);
  useEffect(load, [load]);
  const save = async () => {
    if (!edit) return;
    const row = data?.rows.find((r) => r.key === edit.key);
    const n = edit.limit.trim() === "" ? null : Number(edit.limit);
    // A "check on the site" service has only a billing day to save; a monthly service saves both.
    const body = { service: edit.key, ...(row?.source === "site" ? {} : { limit: n }), ...(row?.period === "month" && (edit.day.trim() !== "" || row.source === "site") ? { billing_day: edit.day.trim() === "" ? null : Number(edit.day) } : {}) };
    try { await call("outreach.usage.set_limit", body); setEdit(null); load(); } catch (e) { setErr(errText(e)); }
  };
  return (
    <GlassCard className="mb-6">
      <h2 className="text-base font-semibold mb-1">Usage and limits</h2>
      <p className="text-xs text-muted mb-3">{data?.note ?? "Counted by this app."}</p>
      {err && <p role="alert" className="text-sm text-danger mb-2 break-words">{err}</p>}
      <ul className="grid gap-3">
        {(data?.rows ?? []).map((r) => {
          const form = edit?.key === r.key && (
            <span className="flex flex-wrap items-end gap-2">
              {r.source !== "site" && <span className="w-28"><Input label="Limit" type="number" min={0} value={edit.limit} onChange={(e) => setEdit({ ...edit, limit: e.target.value })} /></span>}
              {r.period === "month" && <span className="w-36"><Input label="Billing day (1-28)" type="number" min={1} max={28} value={edit.day} onChange={(e) => setEdit({ ...edit, day: e.target.value })} /></span>}
              <Button onClick={save}>Save</Button><Button onClick={() => setEdit(null)}>Cancel</Button>
            </span>
          );
          const open = () => setEdit({ key: r.key, limit: r.limit != null ? String(r.limit) : "", day: r.billing_day != null ? String(r.billing_day) : "" });
          const link = r.link_text && <a className="text-primary underline" href={r.url} target="_blank" rel="noreferrer">{r.link_text}</a>;
          return (
            <li key={r.key} data-testid={`usage-${r.key}`} className="min-w-0">
              {r.source === "site" ? (
                // No number we can read: the name, the link, nothing made up.
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-medium">{r.label}</span>
                  <span className="text-xs text-muted">{link}</span>
                  {r.key === "netlify" && (form || <button className="text-xs text-primary underline" onClick={open}>Billing day</button>)}
                </div>
              ) : (
                <>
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
                    {link}
                    {form || <button className="text-primary underline" onClick={open}>Set limit</button>}
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </GlassCard>
  );
}
