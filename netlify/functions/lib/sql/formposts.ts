// UAT round 4 (A3): submissions that came through a lead's personal form link, read for Today and the Inbox. Read only. Spam and
// submissions with no lead are never listed. Only type imports here, so today.ts and replies.ts can both use it without a cycle.
import type { Sql, Tx } from "../db/client.ts";

type Q = Sql | Tx;
type Row = Record<string, unknown>;
export type FormPost = {
  id: string; lead_id: string; campaign_id: string | null; campaign_name: string | null; business: string | null; is_test: boolean;
  subject: string; text: string; from: string | null; received_at: string | null; check_back_on: string | null;
  lead_status: "not_sorted" | "interested" | "not_now" | "do_not_contact";
};

const textOf = (data: Row, fields: Array<{ name?: string; label?: string }>): string =>
  Object.entries(data).map(([k, v]) => `${fields.find((f) => f.name === k)?.label ?? k}: ${String(v)}`).join("\n");

export async function formPosts(q: Q, o: { campaignId?: string | null; days?: number | null; search?: string | null; limit: number }): Promise<FormPost[]> {
  const cid = o.campaignId ?? null, days = o.days ?? null, term = o.search ?? null;
  const rows = (await (q as Sql)`
    select s.id, s.lead_id, s.data, s.received_at, f.title, f.fields, l.name as business, l.is_test, l.campaign_id, c.name as campaign_name,
           l.data->>'check_back_on' as check_back_on,
           case when l.do_not_contact or l.stop_state = 'do_not_contact' then 'do_not_contact'
                when l.stop_state = 'replied' and l.data->>'reply_status' = 'interested' then 'interested'
                when l.stop_state = 'replied' and l.data->>'reply_status' = 'not_now' then 'not_now'
                else 'not_sorted' end as lead_status
    from form_submissions s join leads l on l.id = s.lead_id and l.merged_into is null
      join lead_forms f on f.slug = s.form_slug left join campaigns c on c.id = l.campaign_id
    where not s.spam
      and (${cid}::text is null or l.campaign_id = ${cid})
      and (${days}::int is null or s.received_at >= now() - make_interval(days => ${days}::int))
      and (${term}::text is null or l.name ilike ${term}::text or s.data::text ilike ${term}::text)
    order by s.received_at desc, s.id limit ${o.limit}`) as unknown as Row[];
  return rows.map((r) => {
    const data = (r.data as Row) ?? {};
    const status = r.lead_status as FormPost["lead_status"];
    return {
      id: String(r.id), lead_id: String(r.lead_id), campaign_id: (r.campaign_id as string | null) ?? null, campaign_name: (r.campaign_name as string | null) ?? null,
      business: (r.business as string | null) ?? null, is_test: r.is_test === true, subject: `Form: ${String(r.title ?? "")}`,
      text: textOf(data, Array.isArray(r.fields) ? (r.fields as Array<{ name?: string; label?: string }>) : []),
      from: typeof data.email === "string" ? data.email : null,
      received_at: r.received_at instanceof Date ? r.received_at.toISOString() : r.received_at == null ? null : String(r.received_at),
      check_back_on: status === "not_now" ? (r.check_back_on as string | null) ?? null : null, lead_status: status,
    };
  });
}
