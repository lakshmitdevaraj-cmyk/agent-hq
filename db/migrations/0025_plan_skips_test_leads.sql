-- P3 run H fixes (your yes, 4 Dec): plan_send skips test leads, and also says how many emails could go today whatever the daily room.
-- Same function as 0024 (same rules and answers) with `not l.is_test` added to the candidate drafts and the postal-address check, and one new
-- key `eligible` (the count before the daily room cuts the list; `items` is still cut to the room). Today's "Emails ready to send" reads `eligible`.

create or replace function plan_send(for_day date, own text[] default '{}', for_campaign text default null) returns jsonb
language plpgsql stable as $$
declare
  t jsonb := send_today(own);
  gaps int[] := settings_email_gaps();
  postal_blank boolean := coalesce(trim((select data->>'postal_address' from outreach_settings where key = 'settings')), '') = '';
  open_countries text[];
  needs_postal text[];
  sent_n int;
  room int;
  us_open boolean := next_working_day(for_day, 'US') = for_day;
  postal_missing boolean;
  items jsonb;
  eligible_n int;
begin
  -- A handful of countries: each checked once.
  select coalesce(array_agg(code), '{}') into open_countries from country_profiles where next_working_day(for_day, code) = for_day;
  select coalesce(array_agg(code), '{}') into needs_postal from country_profiles where postal_address_required and postal_blank;
  sent_n := case when for_day = (t->>'day')::date then (t->>'sent_today')::int else 0 end;
  room := greatest(0, (t->>'limit')::int - sent_n);

  with cand as materialized (
    select e.id, e.campaign_id, e.lead_id, e.step, e.framework, e.to_key, e.created_at, l.is_test,
           coalesce(cp.code, 'US') as country
    from emails e
    join leads l on l.id = e.lead_id
    join campaigns c on c.id = e.campaign_id
    left join country_profiles cp on cp.code = c.country
    where e.status = 'drafted' and not e.is_duplicate and e.review_status = 'ready'
      and l.merged_into is null and not l.excluded and not l.do_not_contact and l.stop_state = 'none' and not l.is_test
      and c.archived_at is null
      and (for_campaign is null or e.campaign_id = for_campaign)
  ),
  open_day as (select * from cand where country = any (open_countries)),
  firsts as (
    select p.id, p.campaign_id, p.lead_id, p.step, 'new'::text as kind, null::date as due_date, p.created_at, 0 as grp
    from open_day p
    where p.step = 1 and not (p.country = any (needs_postal))
      and (p.is_test or not exists (select 1 from emails o where o.to_key = p.to_key and o.id <> p.id
                                      and o.status not in ('drafted', 'failed') and not o.is_duplicate))
  ),
  follows as (
    select p.id, p.campaign_id, p.lead_id, p.step, 'follow_up'::text as kind,
           coalesce(case when fs.steps->(p.step::text)->>'moved_to' ~ '^\d{4}-\d{2}-\d{2}$' then (fs.steps->(p.step::text)->>'moved_to')::date end,
                    (f.sent_at at time zone 'UTC')::date + coalesce(gaps[p.step - 1], gaps[array_length(gaps, 1)], 3)) as due_date,
           p.created_at, 1 as grp
    from open_day p
    join emails f on f.lead_id = p.lead_id and f.campaign_id = p.campaign_id and f.step = 1 and f.framework = 'four-step'
                 and not f.is_duplicate and f.status not in ('drafted', 'failed', 'sending') and f.sent_at is not null
    left join follow_up_state fs on fs.lead_id = p.lead_id and fs.channel = 'email'
    where p.step > 1 and p.framework = 'four-step' and not (p.country = any (needs_postal))
      and coalesce(fs.steps->(p.step::text)->>'skipped', 'false') <> 'true'
      and not exists (select 1 from emails q where q.lead_id = p.lead_id and q.campaign_id = p.campaign_id and q.framework = 'four-step'
                        and not q.is_duplicate and q.step > 1 and q.step < p.step and q.status in ('drafted', 'failed', 'sending')
                        and coalesce(fs.steps->(q.step::text)->>'skipped', 'false') <> 'true')
  ),
  picked as (
    select x.*, row_number() over (order by x.grp, x.due_date nulls first, x.created_at, x.id) as rn
    from (select * from firsts union all select * from follows where due_date <= for_day) x
  )
  select coalesce(jsonb_agg(jsonb_build_object('email_id', id, 'campaign_id', campaign_id, 'lead_id', lead_id, 'step', step,
                                               'kind', kind, 'due_date', due_date) order by rn) filter (where rn <= room), '[]'::jsonb), count(*)::int
    into items, eligible_n
    from picked;
  postal_missing := exists (select 1 from emails e join leads l on l.id = e.lead_id join campaigns c on c.id = e.campaign_id
                            where e.status = 'drafted' and not e.is_duplicate and e.review_status = 'ready'
                              and l.merged_into is null and not l.excluded and not l.do_not_contact and l.stop_state = 'none' and not l.is_test
                              and c.archived_at is null
                              and (for_campaign is null or e.campaign_id = for_campaign)
                              and coalesce((select cp.code from country_profiles cp where cp.code = c.country), 'US') = any (needs_postal)
                              and coalesce((select cp.code from country_profiles cp where cp.code = c.country), 'US') = any (open_countries));
  return jsonb_build_object(
    'day', for_day,
    'working_day', us_open,
    'reason', case when not us_open then 'not a working day (weekend, holiday or blackout date)' end,
    'limit', (t->>'limit')::int,
    'sent_today', sent_n,
    'room', room,
    'eligible', eligible_n,
    'postal_address_missing', postal_missing,
    'items', items);
end $$;
