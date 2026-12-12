-- P2b (C3): approvals the connector asks for. The connector can only *request* (status pending); Lakshmi approves on
-- /approve/<id> with her master key (pending -> approved), and only then can the connector spend it (approved -> used).
-- A request she declines is cancelled; one past expires_at is expired (worked out from the time, never stored).
-- done: the email ids already sent or dropped under this approval. A send that runs out of time leaves the rest for
-- the next call; the approval is used once every listed email is done, and an email is never done twice.
-- approval.create (chunk 11, master key) still makes an approved row at once.
alter table approvals
  add column status text not null default 'approved' check (status in ('pending', 'approved', 'used', 'cancelled')),
  add column requested_by text,
  add column summary jsonb,
  add column done jsonb not null default '[]' check (jsonb_typeof(done) = 'array'),
  alter column approved_by drop not null,
  alter column approved_at drop not null;
update approvals set status = 'used', done = items where used_at is not null;
alter table approvals
  add constraint approvals_pending_unapproved check (status <> 'pending' or (approved_by is null and approved_at is null and used_at is null)),
  add constraint approvals_approved_has_approver check (status not in ('approved', 'used') or (approved_by is not null and approved_at is not null)),
  add constraint approvals_used_when_used check ((status = 'used') = (used_at is not null));
create index approvals_pending on approvals (approved_at desc) where status = 'pending';
