-- Batch 18 Dec, item 20: the "Agent drafted / Agent rewrote" History lines are noise, so they are kept 90 days.
-- Sends, bounces, replies, stops and everything else are kept as before (0010). Forward-only: replaces the function.

create or replace function purge_old_records(as_of timestamptz default now())
returns table (kind text, deleted bigint)
language plpgsql as $$
declare n bigint;
begin
  delete from webhook_events where received_at < as_of - interval '30 days';
  get diagnostics n = row_count; kind := 'webhook_events'; deleted := n; return next;

  delete from activity a where is_webhook_received_entry(a.category, a.summary, a.details) and a.created_at < as_of - interval '30 days';
  get diagnostics n = row_count; kind := 'activity_webhook_received'; deleted := n; return next;

  delete from activity a where a.category = 'system' and not is_webhook_received_entry(a.category, a.summary, a.details) and a.created_at < as_of - interval '90 days';
  get diagnostics n = row_count; kind := 'activity_system'; deleted := n; return next;

  delete from activity a where a.category = 'content' and (a.summary like 'Agent drafted an email %' or a.summary like 'Agent rewrote the draft %') and a.created_at < as_of - interval '90 days';
  get diagnostics n = row_count; kind := 'activity_drafting'; deleted := n; return next;
end $$;

comment on function purge_old_records(timestamptz) is
  'Retention: webhook events and "webhook received" entries 30 days; other system entries and agent drafting lines 90 days; the rest forever.';
