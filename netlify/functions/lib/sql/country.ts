// P3 run K (Settings V1 and V3): country profiles on Postgres, SQL only. A profile is the rules for one country: time zones, the send
// window, working days, spelling, the footer wording and whether a postal address must be in the footer. Holidays (`public_holidays`)
// and blackout dates (`blackout_dates`) belong to it; a blackout row with no country applies to every country (Settings > Sending
// edits those, Settings > Country profiles edits a country's own). `next_working_day` reads all of these, so a change takes effect on
// the next plan. Reading is for any key; every change is the master key's (lib/sql/access.ts).
import { CampaignError } from "./campaigns.ts";
import type { Q } from "./leads.ts";

type Row = Record<string, unknown>;
export type CountryAction = "outreach.country.list" | "outreach.country.update" | "outreach.country.blackout.add" | "outreach.country.blackout.remove"
  | "outreach.country.holiday.add" | "outreach.country.holiday.remove";
export const COUNTRY_ACTIONS: CountryAction[] = ["outreach.country.list", "outreach.country.update", "outreach.country.blackout.add", "outreach.country.blackout.remove",
  "outreach.country.holiday.add", "outreach.country.holiday.remove"];

const fail = (status: number, message: string, code?: string): never => { throw new CampaignError(status, message, code ? { code } : undefined); };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function zone(v: unknown, what: string): string {
  const z = typeof v === "string" ? v.trim() : "";
  try { new Intl.DateTimeFormat("en-US", { timeZone: z }); } catch { fail(400, `${what}: "${z}" is not a time zone name (for example America/Chicago).`); }
  if (!z) fail(400, `${what}: a time zone is needed.`);
  return z;
}
function day(v: unknown, what: string): string {
  const d = typeof v === "string" ? v.trim() : "";
  if (!DAY.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`)) || new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) !== d) fail(400, `${what} must be a date like 2026-12-24.`);
  return d;
}
function text(v: unknown, what: string, max: number, required = true): string {
  if (typeof v !== "string") return fail(400, `${what} must be text.`);
  const t = v.trim();
  if (required && !t) fail(400, `${what} can't be empty.`);
  if (t.length > max) fail(400, `${what} is too long (at most ${max} characters).`);
  return t;
}
const code = (p: Row): string => (typeof p.code === "string" && p.code.trim() ? p.code.trim().toUpperCase() : fail(400, "code required (for example US)"));

async function profile(q: Q, c: string): Promise<Row> {
  const [r] = await q`select * from country_profiles where code = ${c}`;
  return r ?? fail(404, `No country profile "${c}".`, "unknown_country");
}

async function read(q: Q): Promise<Row[]> {
  const [profiles, holidays, blackouts] = await Promise.all([
    q`select code, name, default_time_zone, time_zones, send_window_start::text as send_window_start, send_window_end::text as send_window_end, working_days,
             spelling, footer_signoff, footer_signature, opt_out_line, postal_address_required from country_profiles order by code`,
    q`select country, day::text as day, name from public_holidays order by day`,
    q`select id::text as id, country, starts_on::text as starts_on, ends_on::text as ends_on, note from blackout_dates order by starts_on, id`,
  ]);
  return (profiles as unknown as Row[]).map((c) => ({
    ...c,
    send_window_start: String(c.send_window_start).slice(0, 5), send_window_end: String(c.send_window_end).slice(0, 5),
    holidays: (holidays as unknown as Row[]).filter((h) => h.country === c.code).map((h) => ({ day: h.day, name: h.name })),
    blackout_dates: (blackouts as unknown as Row[]).filter((b) => b.country === c.code || b.country === null).map((b) => ({ id: b.id, country: b.country, starts_on: b.starts_on, ends_on: b.ends_on, note: b.note ?? "" })),
  }));
}

export async function runCountryAction(q: Q, action: CountryAction, p: Row): Promise<unknown> {
  switch (action) {
    case "outreach.country.list": return { countries: await read(q) };

    case "outreach.country.update": {
      const c = code(p);
      const cur = await profile(q, c);
      const set: Row = {};
      if (p.default_time_zone !== undefined) set.default_time_zone = zone(p.default_time_zone, "Default time zone");
      if (p.time_zones !== undefined) {
        const tz = p.time_zones;
        if (!tz || typeof tz !== "object" || Array.isArray(tz)) return fail(400, "time_zones must be a list of state and time zone pairs.");
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(tz as Row)) clean[text(k, "A state code", 8).toUpperCase()] = zone(v, `Time zone for ${k}`);
        set.time_zones = clean;
      }
      const start = p.send_window_start !== undefined ? String(p.send_window_start) : String(cur.send_window_start).slice(0, 5);
      const end = p.send_window_end !== undefined ? String(p.send_window_end) : String(cur.send_window_end).slice(0, 5);
      if (!TIME.test(start) || !TIME.test(end)) return fail(400, "The send window needs times like 08:00 and 10:00.");
      if (start >= end) return fail(400, "The send window must end after it starts.");
      if (p.send_window_start !== undefined) set.send_window_start = start;
      if (p.send_window_end !== undefined) set.send_window_end = end;
      if (p.working_days !== undefined) {
        const d = Array.isArray(p.working_days) ? p.working_days.map(Number) : [];
        if (!d.length || d.some((x) => !Number.isInteger(x) || x < 1 || x > 7) || new Set(d).size !== d.length) return fail(400, "Working days: pick at least one day, 1 (Monday) to 7 (Sunday), each once.");
        set.working_days = [...d].sort((a, b) => a - b);
      }
      if (p.spelling !== undefined) {
        const s = text(p.spelling, "Spelling", 10);
        if (!/^[a-z]{2}-[A-Z]{2}$/.test(s)) return fail(400, "Spelling is a language tag like en-US or en-GB.");
        set.spelling = s;
      }
      for (const [k, max, label] of [["footer_signoff", 60, "Sign-off"], ["footer_signature", 120, "Signature"], ["opt_out_line", 400, "Opt-out wording"]] as const) {
        if (p[k] !== undefined) set[k] = text(p[k], label, max);
      }
      if (p.postal_address_required !== undefined) {
        if (typeof p.postal_address_required !== "boolean") return fail(400, "postal_address_required must be true or false.");
        set.postal_address_required = p.postal_address_required;
      }
      if (!Object.keys(set).length) return fail(400, "Nothing to change.");
      await q`update country_profiles set ${q(set as never, ...(Object.keys(set) as never[]))} where code = ${c}`;
      // The plan must still work after an edit: next_working_day raises for a profile with no working day (checked above) and loops 400 days.
      await q`select next_working_day(current_date, ${c})`;
      return { country: (await read(q)).find((x) => x.code === c) };
    }

    case "outreach.country.blackout.add": {
      const country = p.code === undefined || p.code === null || p.code === "" ? null : code(p);
      if (country) await profile(q, country);
      const from = day(p.starts_on, "Start date"), to = day(p.ends_on ?? p.starts_on, "End date");
      if (to < from) return fail(400, "The end date can't be before the start date.");
      const note = p.note === undefined ? "" : text(p.note, "Note", 200, false);
      const [r] = await q`insert into blackout_dates (country, starts_on, ends_on, note) values (${country}, ${from}::date, ${to}::date, ${note}) returning id::text as id`;
      return { id: r.id, country, starts_on: from, ends_on: to, note };
    }
    case "outreach.country.blackout.remove": {
      const id = Number(p.id);
      if (!Number.isInteger(id)) return fail(400, "id required");
      const r = await q`delete from blackout_dates where id = ${id} returning id`;
      if (!r.length) return fail(404, "No such blackout date.");
      return { removed: true, id: String(id) };
    }

    case "outreach.country.holiday.add": {
      const c = code(p);
      await profile(q, c);
      const d = day(p.day, "Date"), name = text(p.name, "Name", 120);
      await q`insert into public_holidays (country, day, name) values (${c}, ${d}::date, ${name}) on conflict (country, day) do update set name = excluded.name`;
      return { country: c, day: d, name };
    }
    case "outreach.country.holiday.remove": {
      const c = code(p), d = day(p.day, "Date");
      const r = await q`delete from public_holidays where country = ${c} and day = ${d}::date returning day`;
      if (!r.length) return fail(404, "No such holiday.");
      return { removed: true, country: c, day: d };
    }
  }
}
