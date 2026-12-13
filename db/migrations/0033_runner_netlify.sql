-- Batch 13 Dec, item 14 (Lakshmi's yes, 13 Dec 2026): the Netlify fallback may take a runner job, and a job may keep a
-- little state so a worker that runs out of time can carry on (ids only, like the payload; for example an Apify run id).
alter table runner_jobs drop constraint runner_jobs_taken_by_check;
alter table runner_jobs add constraint runner_jobs_taken_by_check check (taken_by in ('instabox', 'github', 'mac', 'netlify'));
alter table runner_jobs add column state jsonb not null default '{}'::jsonb check (jsonb_typeof(state) = 'object');
