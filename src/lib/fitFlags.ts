// The "check first" flags on a lead (lib/sql/fitflags.ts) as the screens show them (batch 13 Dec, item 5). One button keeps the whole lead.
export type FitFlagLead = { fit_flags?: Array<{ code: string; detail: string }> | null; not_fit_kept?: boolean | null };

export function fitFlagView(lead: FitFlagLead): { lines: string[]; kept: boolean; button: "Keep anyway" | "Undo" } | null {
  const lines = (lead.fit_flags ?? []).map((f) => f.detail);
  if (!lines.length) return null;
  const kept = lead.not_fit_kept === true;
  return { lines, kept, button: kept ? "Undo" : "Keep anyway" };
}
