-- P4 part C3 (F42): the homepage screenshot table, now able to say WHY there is no picture and to remember that one was removed.
-- The table already exists (0002). Rows stay out of the lead record and out of every list: only the lead panel reads one, by key.
--   status 'ok'      a picture is stored (jpeg set, bytes <= 60 KB)
--   status 'none'    the check ran and got no picture; reason says why (site_did_not_load, blocked, no_website, shot_failed, too_big)
--   status 'removed' the daily cleanup deleted the picture 60 days after the lead was closed (Do not contact, or last message sent with no reply)
alter table lead_screenshots alter column jpeg drop not null;
alter table lead_screenshots add column status text not null default 'ok' check (status in ('ok', 'none', 'removed'));
alter table lead_screenshots add column reason text;
alter table lead_screenshots add column removed_at timestamptz;
-- New pictures are at most 60 KB (not validated against rows imported earlier).
alter table lead_screenshots add constraint lead_screenshots_small check (status <> 'ok' or (jpeg is not null and bytes <= 61440)) not valid;
alter table lead_screenshots add constraint lead_screenshots_no_jpeg_unless_ok check (status = 'ok' or jpeg is null);
