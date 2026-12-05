-- P4 part A (Lakshmi's yes, 5 Dec 2026): the runner job list (F43). Not `campaign_jobs`, which is a campaign's status row.
-- A job holds ids only (kind + payload), never lead data. `error` and `progress_note` are short codes, so nothing a person
-- wrote can end up in a public GitHub log through them. A job is taken by one runner only (`skip locked`, see lib/sql/runnerjobs.ts).
create table runner_jobs (
  id             uuid primary key default gen_random_uuid(),
  kind           text not null check (kind ~ '^[a-z0-9_]{1,40}$'),
  payload        jsonb not null default '{}'::jsonb check (jsonb_typeof(payload) = 'object'),
  status         text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed', 'paused')),
  progress_done  int not null default 0 check (progress_done >= 0),
  progress_total int not null default 0 check (progress_total >= 0),
  progress_note  text check (progress_note ~ '^[a-z0-9_]{1,40}$'),
  taken_by       text check (taken_by in ('instabox', 'github', 'mac')),
  attempts       int not null default 0,
  error          text check (error ~ '^[a-z0-9_]{1,60}$'),
  paused_until   timestamptz,                         -- a Gemini daily-limit pause: restarts itself the next time any job starts after this
  wake_state     jsonb not null default '{}'::jsonb,  -- which wake was tried (InstaBox, GitHub dispatch), part B
  heartbeat_at   timestamptz,                         -- written with every progress update; a running job with an old one was left by a dead runner
  created_at     timestamptz not null default now(),
  started_at     timestamptz,
  finished_at    timestamptz,
  updated_at     timestamptz not null default now()
);
create index runner_jobs_queue on runner_jobs (status, created_at);
