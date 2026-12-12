// P3 run J: the ONE definition of a "waiting" reply, used by the menu badge, the Today tile and list, and the Inbox filter, so the
// numbers always agree (same idea as `socialDueRows` in today.ts).
//   - A reply is a person's reply: not a test, not a system message, not a bounce report.
//   - It is WAITING while its lead is not sorted yet: reply status empty or "Replied". Interested, Not now and Do not contact
//     (also an automatic polite no, and an opt-out reply) are sorted. A reply with no lead has nothing to sort, so it waits.
//   - Sorting never hides or deletes a reply; "handled" no longer plays a part.
// The lead's status is worked out from the same columns the Lead tracker writes (lib/sql/tracker.ts replyStatusOf): do-not-contact
// flag or stop state, else stop state "replied" with `data.reply_status` interested / not_now, else not sorted.
// This file imports only types: replies.ts imports followups.ts imports today.ts, so a shared file keeps the imports one way.
import type { Sql, Tx } from "../db/client.ts";

type Q = Sql | Tx;
type Frag = ReturnType<Sql>;

/** SQL for a reply's lead status ("not_sorted" | "interested" | "not_now" | "do_not_contact"); aliases: r = replies, l = leads (left join). */
export const leadStatusSql = (q: Q): Frag => (q as Sql)`case
    when r.opt_out or coalesce(l.do_not_contact, false) or l.stop_state = 'do_not_contact' then 'do_not_contact'
    when l.stop_state = 'replied' and l.data->>'reply_status' = 'interested' then 'interested'
    when l.stop_state = 'replied' and l.data->>'reply_status' = 'not_now' then 'not_now'
    else 'not_sorted' end`;

/** A person's reply (the only kind that is ever waiting or sorted). */
export const personSql = (q: Q): Frag => (q as Sql)`(r.kind = 'person' and not r.is_test)`;

/** The number of waiting replies. */
export async function waitingCount(q: Q): Promise<number> {
  const [r] = await (q as Sql)`select count(*)::int as n from replies r left join leads l on l.id = r.lead_id where ${personSql(q)} and ${leadStatusSql(q)} = 'not_sorted'`;
  return Number(r.n);
}
