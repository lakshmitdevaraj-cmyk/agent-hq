-- P4 part A/E (Lakshmi's yes, 5 Dec 2026): one "change number" a returning tab can ask for in one tiny read.
-- A SEQUENCE, not a counter row: nextval takes no row lock, so writes never queue behind each other and the suite's parallel
-- lanes cannot deadlock on it. A rolled-back write still advances it, which only means one extra reload, never a missed one.
create sequence change_seq;

create function bump_change() returns trigger language plpgsql as $$
begin
  perform nextval('change_seq');
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['leads', 'emails', 'replies', 'social_messages', 'lead_social_links', 'follow_up_state',
                           'outreach_settings', 'campaigns', 'campaign_jobs', 'runner_jobs']
  loop
    execute format('create trigger %I after insert or update or delete on %I for each statement execute function bump_change()', 'change_' || t, t);
  end loop;
end $$;

-- The read-only action returns this.
create function change_number() returns bigint language sql stable as $$ select last_value from change_seq $$;
