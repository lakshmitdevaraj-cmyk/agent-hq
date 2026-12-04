// The app's menu and addresses (P3: N1–N7), and what the header search opens. No imports, so `node --test` can load it.

export const MENU = [
  { to: "/", label: "Today" },
  { to: "/outreach", label: "Outreach" },
  { to: "/leads", label: "Lead tracker" },
  { to: "/followups", label: "Follow-ups" },
  { to: "/inbox", label: "Inbox" },
  { to: "/analytics", label: "Analytics" },
  { to: "/settings", label: "Settings" },
] as const;

/** Settings' side menu. Run K turns these into the sections V1–V10. `path` is under /settings. */
export const SETTINGS_SECTIONS = [
  { path: "", label: "General" },
  { path: "forms", label: "Forms" },
  { path: "history", label: "History" },
] as const;

/** Screens that moved under Settings. Removed screens are not listed: their addresses fall through to Today. */
export const REDIRECTS: Record<string, string> = {
  "/activity": "/settings/history",
  "/prospects": "/leads", // renamed Lead tracker (run I)
  "/forms": "/settings/forms",
};

export function redirectFor(pathname: string): string | null {
  if (REDIRECTS[pathname]) return REDIRECTS[pathname];
  return pathname.startsWith("/forms/") ? `/settings${pathname}` : null;
}

export const searchable = (q: string) => q.trim().length >= 2;

export function searchPath(hit: { kind: "lead" | "campaign"; id: string; campaign_id?: string | null }): string {
  const id = encodeURIComponent(hit.id);
  return hit.kind === "lead" ? `/leads?lead=${id}` : `/outreach/${id}`;
}

/** The second line of a lead hit: whatever tells two similar businesses apart. */
export function leadLine(lead: { campaign_name?: string | null; email?: string | null; phone?: string | null }): string {
  return [lead.campaign_name, lead.email, lead.phone].filter(Boolean).join(" · ");
}
