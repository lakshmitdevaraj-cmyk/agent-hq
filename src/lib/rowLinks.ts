// Where a row on Today or Follow-ups goes: the lead panel on that lead, with that draft in view. No imports, so `node --test` can load it.

const CHANNELS = ["facebook", "instagram", "linkedin"];
export type DraftFocus = { email?: number; channel?: "facebook" | "instagram" | "linkedin" };

const path = (leadId: string, extra: Record<string, string> = {}) => `/leads?${new URLSearchParams({ lead: leadId, ...extra })}`;

export const planRowPath = (r: { lead_id: string; step: number | string }): string => path(r.lead_id, { email: String(r.step) });
export const socialRowPath = (r: { lead_id: string; channel: string }): string => path(r.lead_id, { channel: r.channel });
/** A Follow-ups row: the email step or the social channel. A check back has no draft. */
export function followRowPath(r: { lead_id: string; channel: string; step_key: string }): string {
  if (r.channel !== "email") return socialRowPath(r);
  return /^[1-4]$/.test(r.step_key) ? path(r.lead_id, { email: r.step_key }) : path(r.lead_id);
}

/** What the lead page was asked to show. Anything unknown is ignored. */
export function draftFocus(params: URLSearchParams): DraftFocus {
  const email = params.get("email"), channel = params.get("channel");
  return {
    ...(email && /^[1-4]$/.test(email) ? { email: Number(email) } : {}),
    ...(channel && CHANNELS.includes(channel) ? { channel: channel as DraftFocus["channel"] } : {}),
  };
}

/** True for a click on the row itself: not on a link, button or field, and not the end of selecting text. */
export function isRowClick(target: unknown, selected: string): boolean {
  const el = target as { closest?: (s: string) => unknown } | null;
  return !selected && !el?.closest?.("a,button,input,textarea,select,label");
}
