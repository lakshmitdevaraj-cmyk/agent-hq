// P3 run K (Settings: Country profiles, Blackout dates, Links library): plain helpers. No imports, so `node --test` loads this directly.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2026-12-24" gives "24 Dec 2026". Anything that is not a real date gives "". */
function dayText(v: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ""));
  if (!m) return "";
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const real = new Date(Date.UTC(y, mo - 1, d));
  if (mo < 1 || mo > 12 || real.getUTCMonth() !== mo - 1 || real.getUTCDate() !== d) return "";
  return `${d} ${MONTHS[mo - 1]} ${y}`;
}

export const plainDay = dayText;

/** "24 Dec 2026 – 1 Jan 2027"; one day (or no end) is just "24 Dec 2026". */
export function plainRange(starts_on: string | null | undefined, ends_on: string | null | undefined): string {
  const a = dayText(starts_on);
  const b = dayText(ends_on);
  if (!a) return "";
  if (!b || b === a) return a;
  return `${a} – ${b}`;
}

export type Profile = {
  code: string;
  name: string;
  default_time_zone: string;
  time_zones: Record<string, string>;
  send_window_start: string;
  send_window_end: string;
  working_days: number[];
  spelling: string;
  footer_signoff: string;
  footer_signature: string;
  opt_out_line: string;
  postal_address_required: boolean;
};

const sameDays = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const sortedDays = (d: number[]) => [...d].sort((x, y) => x - y);
const sameZones = (a: Record<string, string>, b: Record<string, string>) => {
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
};

/** Only what changed between the saved profile and the edited one (text trimmed; the whole state table when any row changed; working days sorted). {} means nothing to save. */
export function diffProfile(saved: Profile, edited: Profile): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const text = ["default_time_zone", "send_window_start", "send_window_end", "spelling", "footer_signoff", "footer_signature", "opt_out_line"] as const;
  for (const k of text) {
    const v = String(edited[k] ?? "").trim();
    if (v !== String(saved[k] ?? "").trim()) out[k] = v;
  }
  if (!sameZones(saved.time_zones ?? {}, edited.time_zones ?? {})) out.time_zones = edited.time_zones;
  if (!sameDays(sortedDays(saved.working_days ?? []), sortedDays(edited.working_days ?? []))) out.working_days = sortedDays(edited.working_days ?? []);
  if (Boolean(saved.postal_address_required) !== Boolean(edited.postal_address_required)) out.postal_address_required = Boolean(edited.postal_address_required);
  return out;
}

export function windowProblem(start: string, end: string): string | null {
  if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return "Pick a start and an end time for the send window.";
  if (start >= end) return "The send window must end after it starts.";
  return null;
}

export const WEEKDAYS = [
  { value: 1, label: "Mon" }, { value: 2, label: "Tue" }, { value: 3, label: "Wed" }, { value: 4, label: "Thu" },
  { value: 5, label: "Fri" }, { value: 6, label: "Sat" }, { value: 7, label: "Sun" },
];

export function toggleDay(days: number[], day: number): number[] {
  return sortedDays(days.includes(day) ? days.filter((d) => d !== day) : [...days, day]);
}

export type ZoneRow = { state: string; zone: string };

export function zoneRows(zones: Record<string, string>): ZoneRow[] {
  return Object.keys(zones ?? {}).sort().map((state) => ({ state, zone: zones[state] }));
}

/** The editable rows back into the table the server wants. A problem is plain words; the table is empty when there is one. */
export function rowsToZones(rows: ZoneRow[]): { zones: Record<string, string>; problem: string | null } {
  const zones: Record<string, string> = {};
  for (const r of rows) {
    const state = r.state.trim().toUpperCase();
    const zone = r.zone.trim();
    if (!state) return { zones: {}, problem: "Every row needs a state code, for example TX." };
    if (!zone) return { zones: {}, problem: `${state} needs a time zone, for example America/Chicago.` };
    if (Object.prototype.hasOwnProperty.call(zones, state)) return { zones: {}, problem: `${state} is in the list twice.` };
    zones[state] = zone;
  }
  return { zones, problem: null };
}

/** "Thanks, Sample Team. Reply STOP to opt out." */
export function footerPreview(signoff: string, signature: string, optOut: string): string {
  const head = [signoff.trim(), signature.trim()].filter(Boolean).join(", ");
  return [head, optOut.trim()].filter(Boolean).join(head && optOut.trim() ? ". " : "");
}

export type Blackout = { id: string; country: string | null; starts_on: string; ends_on: string; note: string };

const bySoonest = (a: Blackout, b: Blackout) => (a.starts_on < b.starts_on ? -1 : a.starts_on > b.starts_on ? 1 : Number(a.id) - Number(b.id));
/** The rows that apply to every country (Sending), soonest first. */
export const sharedBlackouts = (rows: Blackout[]): Blackout[] => rows.filter((r) => r.country === null).sort(bySoonest);
/** The rows that belong to one country, soonest first. */
export const ownBlackouts = (rows: Blackout[]): Blackout[] => rows.filter((r) => r.country !== null).sort(bySoonest);

export function blackoutProblem(from: string, to: string): string | null {
  if (!dayText(from)) return "Pick the first day.";
  if (to && !dayText(to)) return "The last day is not a real date.";
  if (to && to < from) return "The last day can't be before the first day.";
  return null;
}

export function blackoutRequest(f: { starts_on: string; ends_on: string; note: string }, code: string | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (code) out.code = code;
  out.starts_on = f.starts_on;
  if (f.ends_on) out.ends_on = f.ends_on;
  if (f.note.trim()) out.note = f.note.trim();
  return out;
}

// Links library: the kinds the server accepts (type), and the request it wants.
export const LINK_KINDS = [
  { value: "site", label: "Website" }, { value: "booking", label: "Booking page" }, { value: "demo", label: "Demo" },
  { value: "video", label: "Video" }, { value: "doc", label: "Document" }, { value: "other", label: "Other" },
];

export type LinkForm = { name: string; url: string; type?: string; utm_source?: string; utm_medium?: string; utm_campaign?: string };

export function linkProblem(f: { name: string; url: string }): string | null {
  if (!f.name.trim()) return "Give the link a name.";
  if (!/^https:\/\/[^\s/]+\S*$/i.test(f.url.trim())) return "The link must start with https://";
  return null;
}

export function linkRequest(f: LinkForm): { name: string; url: string; type: string; utm: Record<string, string> } {
  const utm: Record<string, string> = {};
  for (const [k, v] of [["source", f.utm_source], ["medium", f.utm_medium], ["campaign", f.utm_campaign]] as const) {
    if ((v ?? "").trim()) utm[k] = (v as string).trim();
  }
  return { name: f.name.trim(), url: f.url.trim(), type: f.type || "other", utm };
}

export function tagsText(utm: Record<string, string> | null | undefined): string {
  const parts = Object.entries(utm ?? {}).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`);
  return parts.length ? parts.join(", ") : "none";
}
