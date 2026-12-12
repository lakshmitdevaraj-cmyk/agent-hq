-- P4 part F4 (F29): what we use of each outside service, counted by us. Calls made and data read, per service and day (the day of the service's own reset).
-- Forward-only. Counts only: no lead data, no text, no keys.
--
-- No single shared counter row: each write picks one of 16 shards at random, so two callers at the same moment almost never touch the
-- same row, and usage_add is its own statement (the app calls it outside the request's transaction), so a count never waits behind
-- a write and never holds a lock past its own statement. Reading sums the shards.
create table usage_counts (
  service    text        not null,                 -- gemini, apify, agentmail, deepseek (more later, e.g. retell)
  day        date        not null,                 -- the day in THE SERVICE'S OWN reset time zone, worked out by the app (see usage_add)
  shard      smallint    not null check (shard between 0 and 15),
  source     text        not null default 'app',   -- app, runner
  calls      integer     not null default 0 check (calls >= 0),
  bytes      bigint      not null default 0 check (bytes >= 0),   -- approximate: what we saw in answers, not what the service bills
  updated_at timestamptz not null default now(),
  primary key (service, day, shard, source)
);
create index usage_counts_day on usage_counts (day);

-- The DAY comes from the app (p_day), worked out in the service's own reset time zone: Gemini's day resets at midnight Pacific
-- (America/Los_Angeles, 1:30 pm IST in winter), the others use UTC; a monthly service is summed from its billing day (Settings) when read.
-- The database does not guess a day, so a count always lands on the day the service itself will reset.
create function usage_add(p_service text, p_day date, p_calls integer, p_bytes bigint, p_source text default 'app') returns void
language sql as $$
  insert into usage_counts (service, day, shard, source, calls, bytes)
  values (p_service, p_day, floor(random() * 16)::smallint, p_source, greatest(p_calls, 0), greatest(p_bytes, 0))
  on conflict (service, day, shard, source)
  do update set calls = usage_counts.calls + excluded.calls, bytes = usage_counts.bytes + excluded.bytes, updated_at = now()
$$;

-- Rows older than 400 days are never read; the read action ignores them and a later clean-up job may remove them.
