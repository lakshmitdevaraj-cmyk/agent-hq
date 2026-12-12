-- P3 run H (S2): a campaign can be archived. Nothing is deleted; the list hides archived campaigns unless the Archived
-- filter is on. The placeholder campaign for orphan rows (R10) is created with archived_at set.
alter table campaigns add column archived_at timestamptz;
create index campaigns_archived on campaigns (archived_at) where archived_at is not null;
