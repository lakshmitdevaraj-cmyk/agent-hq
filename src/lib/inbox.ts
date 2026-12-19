// P3 run J: the Inbox's plain helpers (no React, no network). The page is src/pages/Inbox.tsx.

export type LeadStatus = "not_sorted" | "interested" | "not_now" | "do_not_contact";
export type StatusFilter = "all" | LeadStatus;
export type InboxFilters = { status: StatusFilter; campaign_id: string; days: 0 | 7 | 30; search: string };

/** The Reply status choices, in the agreed order. "Not sorted yet" is what the menu badge counts. */
export const STATUS_TABS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All" },
  { value: "not_sorted", label: "Not sorted yet" },
  { value: "interested", label: "Interested" },
  { value: "not_now", label: "Not now" },
  { value: "do_not_contact", label: "Do not contact" },
];
export const DATE_OPTIONS: Array<{ value: 0 | 7 | 30; label: string }> = [
  { value: 0, label: "All time" },
  { value: 7, label: "Last 7 days" },
  { value: 30, label: "Last 30 days" },
];
export const DEFAULT_FILTERS: InboxFilters = { status: "all", campaign_id: "", days: 0, search: "" };

export type InboxItem = {
  id: string; lead_id: string | null; campaign_id: string | null; campaign_name: string | null; business: string | null;
  from: string | null; subject: string | null; text: string | null; received_at: string; lead_status: LeadStatus; check_back_on: string | null; waiting: boolean;
  flag: "unauthenticated" | "spam" | "blocked" | null; is_test: boolean; opt_out: boolean; our_reply: { sent_at: string; to: string; subject: string } | null;
  /** "form" for a submission through the lead's personal form link: nothing to delete or answer here. */
  kind?: string | null;
  matched_by?: "address" | "hand" | null;
};
export type InboxCounts = { waiting: number; not_sorted: number; interested: number; not_now: number; do_not_contact: number; all: number };
export type InboxAnswer = { items: InboxItem[]; counts: InboxCounts };

/** The request for outreach.inbox.list: what is not chosen is left out. */
export function toRequest(f: InboxFilters, o: { system?: boolean } = {}): Record<string, unknown> {
  const r: Record<string, unknown> = {};
  if (f.status !== "all") r.status = f.status;
  if (f.campaign_id) r.campaign_id = f.campaign_id;
  if (f.days) r.days = f.days;
  if (f.search.trim()) r.search = f.search.trim();
  if (o.system) r.system = true;
  return r;
}

export function statusLabel(s: string): string {
  return s === "interested" ? "Interested" : s === "not_now" ? "Not now" : s === "do_not_contact" ? "Do not contact" : "Not sorted yet";
}

/** Puts `snippet` into `text` at `pos` (clamped), with a space on a side only when the neighbour is not already white space. */
export function insertAt(text: string, pos: number, snippet: string): { text: string; caret: number } {
  const at = Math.max(0, Math.min(text.length, Math.floor(Number.isFinite(pos) ? pos : text.length)));
  const before = text.slice(0, at), after = text.slice(at);
  const lead = before && !/\s$/.test(before) ? " " : "";
  const trail = after && !/^\s/.test(after) ? " " : "";
  const added = lead + snippet + trail;
  return { text: before + added + after, caret: before.length + lead.length + snippet.length };
}

export type SendPreview = { to: string; subject: string; text: string; inbox_id: string; postal_address_set: boolean };
/** What the confirm shows before a reply goes out: who, from which inbox, the subject and the text with its footer. */
export function confirmText(pv: SendPreview): string {
  const warn = pv.postal_address_set ? "" : "\n\nNo postal address in the footer. US law (CAN-SPAM) requires one for commercial email.";
  return `Send this reply via AgentMail, in the same thread? This will hit the real recipient's inbox.\n\nTo: ${pv.to}\nFrom inbox: ${pv.inbox_id}\nSubject: ${pv.subject}\n\n${pv.text}${warn}`;
}
