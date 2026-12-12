// Plain helpers for Settings, Connections and Change master key. No imports: tested with node --test.

export const masterKeyCopy = {
  card: "This key signs this browser in. It is never shown.",
  confirm: "Your old key stops working at once. Save the new one in your password manager.",
  once: "This is the only time it is shown.",
  onceAgentKey: "This is the only time it is shown. It cannot be shown again.",
  copied: "Copied",
  copyRefused: "Select the key and copy it by hand",
};

/** Four dots and the last 4 characters. A short or empty value shows only the dots. */
export function maskKey(key: string | null | undefined): string {
  const k = typeof key === "string" ? key : "";
  return "••••" + (k.length >= 4 ? k.slice(-4) : "");
}

export const SCOPES = [
  { value: "read", label: "Read only", help: "Can look at everything and change nothing." },
  { value: "drafts", label: "Drafts", help: "Can look and write drafts, but cannot send an email." },
  { value: "send", label: "Can send", help: "Can also send emails. Give this only to a tool you trust." },
];
export const DEFAULT_SCOPE = "drafts";

export function scopeLabel(scope: string | null | undefined): string {
  if (!scope) return "No key";
  return SCOPES.find((s) => s.value === scope)?.label ?? scope;
}

export function scopeHelp(scope: string | null | undefined): string {
  return SCOPES.find((s) => s.value === scope)?.help ?? "";
}

export type SessionStatus = { label: "Live" | "Revoked" | "Expired"; tone: "ok" | "neutral"; canRevoke: boolean };

export function sessionStatus(s: { live?: boolean; revoked_at?: string | null }): SessionStatus {
  if (s.revoked_at) return { label: "Revoked", tone: "neutral", canRevoke: false };
  if (s.live === true) return { label: "Live", tone: "ok", canRevoke: true };
  return { label: "Expired", tone: "neutral", canRevoke: false };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "1 Dec 2025", or "" when there is no usable date. */
export function dateText(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "5 min ago", "3 hours ago", "2 days ago", a date after 30 days, or "never". */
export function lastUsedText(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "never";
  const mins = Math.floor((now.getTime() - t) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  if (days <= 30) return `${days} ${days === 1 ? "day" : "days"} ago`;
  return dateText(iso);
}

/** The address AgentMail sends events to. Empty when either part is missing. */
export function webhookAddress(origin: string, id: string): string {
  if (!origin || !id) return "";
  return `${origin.replace(/\/+$/, "")}/api/webhook/${id}`;
}

export function eventSummary(status: { last_event_at?: string | null; events_30d?: number } | undefined, now: Date = new Date()): string {
  if (!status || !status.last_event_at) return "No events yet.";
  const n = Number(status.events_30d ?? 0);
  return `Last event ${lastUsedText(status.last_event_at, now)}. ${n} ${n === 1 ? "event" : "events"} in the last 30 days.`;
}

export function testResultText(r: { ok?: boolean; hint?: string; new_events?: number }): string {
  if (r.ok) return "Event received";
  return r.hint || "No event yet. It can take up to a minute.";
}

export type NewKeyResult = { ok: true; request: { name: string; role?: string; scope: string } } | { ok: false; message: string };

/** Check the "New access key" form and build the request. An unknown power becomes Drafts. */
export function validateNewKey(f: { name: string; role: string; scope: string }): NewKeyResult {
  const name = f.name.trim();
  if (!name) return { ok: false, message: "Give the key a name." };
  const role = f.role.trim();
  const scope = SCOPES.some((s) => s.value === f.scope) ? f.scope : DEFAULT_SCOPE;
  return { ok: true, request: { name, ...(role ? { role } : {}), scope } };
}

/** Under a service key: says when the last Test passed. Nothing after a failed test (the card shows the failure) or before any. */
export function testPassedText(last: { ok?: boolean; at?: string } | null | undefined): string | null {
  if (!last?.ok || !last.at) return null;
  const d = new Date(last.at);
  return Number.isNaN(d.getTime()) ? null : `Test passed at ${d.toLocaleString()}`;
}

export const signingSecretAsk = "Replace the saved AgentMail signing secret? Replies are refused if the new one does not match. Save it?";
