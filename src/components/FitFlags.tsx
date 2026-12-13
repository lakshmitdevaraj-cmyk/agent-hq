import { useState } from "react";
import { call } from "@/lib/api";
import { fitFlagView, type FitFlagLead } from "@/lib/fitFlags";

/** Why this lead is not drafted, with "Keep anyway" (saved as "kept by you") and Undo. */
export function FitFlags({ lead, onSaved }: { lead: FitFlagLead & { id: string; campaign_id?: string | null }; onSaved: (patch: { not_fit_kept: boolean }) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const view = fitFlagView(lead);
  if (!view || !lead.campaign_id) return null;
  async function set(kept: boolean) {
    setBusy(true);
    setErr(null);
    try {
      await call("outreach.leads.update", { campaign_id: lead.campaign_id, lead_id: lead.id, not_fit_kept: kept });
      onSaved({ not_fit_kept: kept });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="rounded-lg bg-fg/[0.03] border border-line p-3 flex flex-col gap-1.5" data-testid="fit-flags">
      <p className="text-label font-semibold text-amber">{view.kept ? "Kept by you: drafts are allowed" : "Check first: no drafts while this is flagged"}</p>
      <ul className="text-label text-fg2 list-disc pl-4">
        {view.lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
      <div>
        <button type="button" disabled={busy} onClick={() => void set(!view.kept)} className="px-3 py-1.5 rounded-md bg-fg/5 border border-line text-fg text-xs font-bold disabled:opacity-40">
          {view.button}
        </button>
      </div>
      {err && <p className="text-label text-red" role="alert">{err}</p>}
    </div>
  );
}
