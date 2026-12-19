// P4 part F4 (F29): the rows of the usage and limits card, worked out from counts and limits. Pure: no database, no outside call.
// One row per service in SERVICES (data, so Retell is one more entry later). A service that gives no usage number we can count or read for
// free shows its limit and "check on the site" with a link. A paid endpoint is never called to read usage.
import { RESET_ZONE, usageDay } from "./usage.ts";

export type Period = "day" | "month";
export type ServiceDef = {
  key: string; label: string; period: Period; unit: string;
  /** counted = we count our own calls; site = no number we can read for free, so the card says "check on the site". */
  source: "counted" | "site";
  url: string;
  /** Shown when no limit is saved (the plan's published limit, to be confirmed by Lakshmi), or null. */
  defaultLimit?: number | null;
  note?: string;
  /** A second row over another service's counts (AgentMail: 100 a day and 3,000 a month, both from the one count). */
  countsAs?: string;
  /** UAT 6: what to show when nothing could be read from the service and no limit is saved (Apify: the free plan's $5 a month). */
  noRead?: { unit: string; limit: number };
  /** The billing day to use when none is saved in Settings (Apify's cycle starts on the 24th). */
  defaultBillingDay?: number;
};
export const SERVICES: ServiceDef[] = [
  { key: "apify", label: "Apify", period: "month", unit: "runs", source: "counted", noRead: { unit: "USD this month", limit: 5 }, defaultBillingDay: 24, url: "https://console.apify.com/billing", note: "Apify's own spend this month is read free from Apify. If that read is not possible, the free plan's $5 a month is shown and you check the site." },
  { key: "neon", label: "Neon", period: "month", unit: "compute hours", source: "site", url: "https://console.neon.tech", note: "No free usage read on this plan." },
  { key: "gemini", label: "Gemini", period: "day", unit: "calls", source: "counted", url: "https://aistudio.google.com/usage", note: "Counts our calls. Resets at midnight Pacific (1:30 pm IST in winter, 12:30 pm in summer)." },
  { key: "netlify", label: "Netlify", period: "month", unit: "credits", source: "site", url: "https://app.netlify.com", note: "Netlify's usage numbers are not in a documented API." },
  { key: "agentmail", label: "AgentMail (a day)", period: "day", unit: "emails", source: "counted", url: "https://console.agentmail.to", defaultLimit: 100, note: "Counts the emails we send. 100 a day is the Free plan's limit." },
  { key: "agentmail_month", label: "AgentMail (a month)", period: "month", unit: "emails", source: "counted", countsAs: "agentmail", url: "https://console.agentmail.to", defaultLimit: 3000, note: "The same count over the billing month. 3,000 a month is the Free plan's limit." },
  { key: "instabox", label: "InstaBox", period: "month", unit: "hours", source: "site", url: "https://instabox.sh", note: "No usage read found." },
  { key: "github", label: "GitHub Actions", period: "month", unit: "minutes", source: "site", url: "https://github.com/settings/billing", note: "Needs a user-scope token we do not hold." },
];

export type Limits = Record<string, { limit?: number | null; billing_day?: number | null } | undefined>;
export type Counts = Record<string, { today: number; month: number; bytes_today: number }>;
export type Level = "ok" | "amber" | "red" | "unknown";
export type UsageRow = {
  key: string; label: string; unit: string; period: Period; source: ServiceDef["source"];
  used: number | null; limit: number | null; limit_is_default: boolean; percent: number | null; level: Level;
  resets_on: string; resets_note: string; url: string; link_text: string | null; note: string;
  /** The billing day in use for a monthly service (saved, else the service's default), for the Set limit form. */
  billing_day: number | null;
};

/** Amber from 80 %, red from 95 %. No limit or no number: unknown (never a colour). */
export const levelOf = (used: number | null, limit: number | null): Level => {
  if (used == null || limit == null || limit <= 0) return "unknown";
  const p = (used / limit) * 100;
  return p >= 95 ? "red" : p >= 80 ? "amber" : "ok";
};

const add = (ymd: string, days: number): string => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const clampDay = (y: number, m: number, d: number): string => { const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return `${y}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`; };

/** The first day of the billing month that holds `day`, and the day the next one starts. billing_day 1..28 (a longer month is clamped). */
export function cycleOf(day: string, billingDay: number): { start: string; next: string } {
  const bd = Math.min(28, Math.max(1, Math.trunc(billingDay || 1)));
  const [y, m, d] = day.split("-").map(Number);
  const thisStart = clampDay(y, m, bd);
  const prevM = m === 1 ? [y - 1, 12] : [y, m - 1], nextM = m === 12 ? [y + 1, 1] : [y, m + 1];
  const start = d >= bd ? thisStart : clampDay(prevM[0], prevM[1], bd);
  const next = d >= bd ? clampDay(nextM[0], nextM[1], bd) : thisStart;
  return { start, next };
}

/** The reset of a service, in its own zone: the date it happens and a plain sentence. */
export function resetOf(def: ServiceDef, now: Date, billingDay: number): { on: string; note: string } {
  const today = usageDay(def.key, now);
  if (def.period === "day") {
    const on = add(today, 1);
    return { on, note: RESET_ZONE[def.key] ? `Resets at midnight ${RESET_ZONE[def.key].split("/")[1].replace("_", " ")} time` : "Resets at midnight UTC (5:30 am IST)" };
  }
  const { next } = cycleOf(today, billingDay);
  return { on: next, note: `Billing month starts on day ${Math.min(28, Math.max(1, Math.trunc(billingDay || 1)))}` };
}

/** A number read from the service itself (free read), in place of our own count. */
export type Reads = Record<string, { used: number; limit: number | null; unit: string; ends_on?: string | null } | undefined>;

export function usageRows(counts: Counts, limits: Limits, now: Date = new Date(), defs: ServiceDef[] = SERVICES, reads: Reads = {}): UsageRow[] {
  return defs.map((def) => {
    const l = limits[def.key] ?? {};
    const own = typeof l.limit === "number" && l.limit > 0 ? l.limit : null;
    const limit = own ?? (def.defaultLimit ?? null);
    const c = counts[def.countsAs ?? def.key];
    const read = reads[def.key];
    // UAT 6: no read and no limit of your own: the plan's defaults, no number made up from our run count (it counts runs, the limit is dollars).
    const planDefault = !read && own == null && def.noRead != null;
    const used = read ? read.used : planDefault ? null : def.source === "counted" ? (c ? (def.period === "day" ? c.today : c.month) : 0) : null;
    const reset = resetOf(def, now, Number(l.billing_day) || (def.countsAs ? Number(limits[def.countsAs]?.billing_day) || 1 : def.defaultBillingDay ?? 1));
    // A read gives the plan's own limit; a limit saved in Settings still wins.
    const lim = read ? (own ?? read.limit) : planDefault ? def.noRead!.limit : limit;
    return {
      key: def.key, label: def.label, unit: read ? read.unit : planDefault ? def.noRead!.unit : def.unit, period: def.period, source: def.source,
      used, limit: lim, limit_is_default: !read && own == null && (def.defaultLimit != null || planDefault), percent: used != null && lim ? Math.min(100, (used / lim) * 100) : null,
      level: levelOf(used, lim), resets_on: read?.ends_on ?? reset.on, resets_note: read ? "Read from the service" : reset.note, url: def.url, link_text: def.source === "site" ? "Check on the site" : planDefault ? "check on the site" : null,
      billing_day: def.period === "month" ? Number(l.billing_day) || def.defaultBillingDay || null : null,
      note: read ? "Read free from the service itself." : def.note ?? "",
    };
  });
}
