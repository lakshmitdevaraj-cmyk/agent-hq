-- P4 (Lakshmi's yes, 5 Dec 2026): the change number moves only when rows REALLY changed. 0028's statement triggers fired even
-- when 0 rows changed (a no-op update, the paused-job wake-up, the follow-ups refresh marker). Now: one trigger per event, with
-- transition tables. Insert/delete bump when the statement touched any row; update bumps only when the new rows differ from the old
-- ones (EXCEPT ALL, whole rows). Still a sequence (no row lock). In `outreach_settings` the follow-ups refresh marker is
-- bookkeeping, not something a screen shows, so it never moves the number.
do $$
declare t text;
begin
  foreach t in array array['leads', 'emails', 'replies', 'social_messages', 'lead_social_links', 'follow_up_state',
                           'outreach_settings', 'campaigns', 'campaign_jobs', 'runner_jobs']
  loop
    execute format('drop trigger change_%s on %I', t, t);
  end loop;
end $$;
drop function bump_change();

create function bump_ins() returns trigger language plpgsql as $$
begin
  if exists (select 1 from new_t) then perform nextval('change_seq'); end if;
  return null;
end $$;
create function bump_del() returns trigger language plpgsql as $$
begin
  if exists (select 1 from old_t) then perform nextval('change_seq'); end if;
  return null;
end $$;
create function bump_upd() returns trigger language plpgsql as $$
begin
  if exists (select * from (select * from new_t except all select * from old_t) d) then perform nextval('change_seq'); end if;
  return null;
end $$;
-- outreach_settings: the same, leaving out the follow-ups refresh marker.
create function bump_ins_s() returns trigger language plpgsql as $$
begin
  if exists (select 1 from new_t where key <> 'follow_ups_refresh') then perform nextval('change_seq'); end if;
  return null;
end $$;
create function bump_del_s() returns trigger language plpgsql as $$
begin
  if exists (select 1 from old_t where key <> 'follow_ups_refresh') then perform nextval('change_seq'); end if;
  return null;
end $$;
create function bump_upd_s() returns trigger language plpgsql as $$
begin
  if exists (select * from (select * from new_t where key <> 'follow_ups_refresh' except all select * from old_t where key <> 'follow_ups_refresh') d) then perform nextval('change_seq'); end if;
  return null;
end $$;

do $$
declare t text; sfx text;
begin
  foreach t in array array['leads', 'emails', 'replies', 'social_messages', 'lead_social_links', 'follow_up_state',
                           'outreach_settings', 'campaigns', 'campaign_jobs', 'runner_jobs']
  loop
    sfx := case when t = 'outreach_settings' then '_s' else '' end;
    execute format('create trigger change_%s_i after insert on %I referencing new table as new_t for each statement execute function bump_ins%s()', t, t, sfx);
    execute format('create trigger change_%s_u after update on %I referencing old table as old_t new table as new_t for each statement execute function bump_upd%s()', t, t, sfx);
    execute format('create trigger change_%s_d after delete on %I referencing old table as old_t for each statement execute function bump_del%s()', t, t, sfx);
  end loop;
end $$;
