// The extra check for sends asked for by the connector (batch 13 Dec, item 15), run by lib/sql/send.ts inside the same
// transaction that claims the drafts, under one lock, so two calls can't both pass. The app's Send button doesn't use it.
//   - the address and the text must be the ones that were shown (to_email, version);
//   - the draft must be in today's send plan (plan_send: daily limit, weekdays, holidays, blackout dates, follow-up order),
//     with emails that are being sent right now also taking a place under the limit.
import type { Q } from "../sql/leads.ts";
import { draftVersion } from "./version.ts";

export type Shown = { to_email: string; version: string };
export type Refusal = { code: string; reason: string };
type Plan = { working_day: boolean; room: number; eligible: number; items: Array<{ email_id: string }> };

export function sendGate(shown: Map<string, Shown>, o: { now: Date; ownAddresses: string[] }) {
  return async (q: Q, ids: string[]): Promise<Map<string, Refusal>> => {
    await q`select pg_advisory_xact_lock(hashtext('alcance:connector-send'))`;
    const [{ day }] = await q`select (${o.now.toISOString()}::timestamptz at time zone settings_time_zone())::date::text as day`;
    const [{ p }] = await q`select plan_send(${day as string}::date, ${o.ownAddresses}::text[], null) as p`;
    const plan = p as Plan;
    const [{ n }] = await q`select count(*)::int as n from emails e left join leads l on l.id = e.lead_id
      where e.status = 'sending' and not coalesce(l.is_test, false) and (e.updated_at at time zone settings_time_zone())::date = (now() at time zone settings_time_zone())::date`;
    const room = Math.max(0, plan.room - (n as number));
    const allowed = new Set(plan.items.slice(0, room).map((i) => i.email_id));
    const rows = await q`select e.id, e.step, e.to_email, e.subject, e.body_text, e.sender_name, l.is_test from emails e left join leads l on l.id = e.lead_id where e.id = any(${ids})`;
    const out = new Map<string, Refusal>();
    for (const r of rows) {
      const id = String(r.id), s = shown.get(id);
      const no = (code: string, reason: string) => void out.set(id, { code, reason });
      if (!s || s.to_email !== r.to_email) no("wrong_address", "The address is not the one on the draft now");
      else if (s.version !== draftVersion(r)) no("changed", "The draft was edited after it was shown: read it again");
      else if (allowed.has(id)) continue;
      else if (r.is_test) no("test_lead", "Test leads are not in the send plan: send test emails from the app");
      else if (!plan.working_day) no("not_working_day", "Not a working day (weekend, holiday or blackout date)");
      // The plan is cut at the limit and doesn't say what it cut. A first email that passed every other check is over the limit
      // when more could go than there is room for; a follow-up may also just not be due yet, so its reason names both.
      else if (room === 0 || plan.items.some((i) => i.email_id === id) || (r.step === 1 && plan.eligible > plan.room)) no("over_limit", "Over today's send limit");
      else no("not_in_plan", "Not in today's send plan (a follow-up that is not due or out of order, over today's limit, or the day is closed for its country)");
    }
    return out;
  };
}
