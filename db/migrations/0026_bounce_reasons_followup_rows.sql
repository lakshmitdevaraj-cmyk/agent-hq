-- P3 run J.
-- 1. Bounce reasons. AgentMail's message.bounced event carries bounce.type (Permanent / Transient), bounce.sub_type (General,
--    Suppressed, MailboxFull ...) and, per recipient, the server's code in recipients[].status (5.1.1 ...). They are kept on the
--    bounced email and on the bounced-address record. The plain reason is NOT stored: lib/bounce.ts works it out when it is
--    shown, so the wording and the rules can change without touching data. Null = no reason recorded (old bounces, or an
--    event without the fields).
alter table emails
  add column bounce_type text,
  add column bounce_sub_type text,
  add column bounce_code text;
alter table contacts
  add column bounce_type text,
  add column bounce_sub_type text,
  add column bounce_code text;

-- 2. Follow-ups speed. `follow_ups.row` keeps the worked-out row whole (name, step label, text, bucket, page link ...), so
--    followups.list can read the stored rows and recalculate only the leads that changed since the last refresh. A row with
--    no `row` (written before this migration) makes the next list rebuild everything once.
alter table follow_ups add column row jsonb;
