# Handoff: Alcance P1 (database) to P2

P1 was accepted on 26 November 2026. P2 (data layer and rules) comes as its own prompt. This repo is **public**: never commit keys, connection strings, export data, real lead names or email addresses.

Read `db/README.md` too. It lists the tables.

## Where things are

| What | Where |
|---|---|
| Work so far | branch `rebuild/p1-database` (from `origin/main` at `bb1db3a`). `main` is unchanged. No app code changed |
| Neon project | `alcance`, AWS US East 2 (Ohio), Postgres 18 |
| Neon branches | `production` (empty until P5), `dev` (the imported copy). `perf` was deleted after the timings |
| Secrets | `db/local/.env`, git-ignored. Names: `DEV_DATABASE_URL`, `DEV_DIRECT_URL`, `PERF_DATABASE_URL`, `PERF_DIRECT_URL`, `ALCANCE_MASTER_KEY`, `NETLIFY_PROJECT_ID`. The two `PERF_` values point to the deleted branch. Never open, print or commit the file |
| Live export | `~/agent-hq-backups/p1-2026-11-26/` (outside the repo): one `.jsonl` per store, `manifest.json`, `decisions.json`, `import-report-dev.json` |
| Reports | `~/Documents/ShiftForge HQ/p1-reports/` (outside the repo). Lakshmi wants every report saved there, with email addresses masked |
| Netlify CLI | `~/agent-hq-backups/tools/`, used only through `scripts/db/netlify-read.mjs` |

## What P1 built

- **Migrations** `db/migrations/0001` to `0007`: extensions (`pg_trgm`), campaigns and leads, messages and replies, the other stores, countries (US profile, holidays, blackout dates, `next_working_day(date, country)`), indexes, triggers that protect manual emails and social links. All are applied to `dev`. **Never edit an applied file; add `0008` onwards.**
- **Scripts** in `scripts/db/`:

| Script | Does |
|---|---|
| `env.mjs`, `check.mjs` | connection (DNS workaround, certificate check) and a connection test |
| `migrate.mjs` | applies new migrations; refuses an edited or missing applied file |
| `export.mjs`, `export-cli.mjs`, `export-lib.mjs`, `netlify-read.mjs`, `verify-export.mjs` | read-only export of the live data, secrets removed |
| `read-export.mjs`, `transform.mjs`, `normalise.mjs`, `rules.ts`, `rules.mjs`, `load.mjs`, `import.mjs` | import; reuses the live rules from `netlify/functions/lib/` |
| `place-merges.mjs`, `decide.mjs` | records the approved clean-up |
| `reports.mjs`, `proofs.mjs`, `mask.mjs`, `queries.mjs` | reports and proofs |
| `seed-perf.mjs`, `bench.mjs` | speed test on a `perf` branch |

- **Tests** in `scripts/db/test/`: 46, all passing on 26 November. The database ones run on `dev` inside transactions that are rolled back.
- One new devDependency: `postgres`.

## How to run

    node scripts/db/check.mjs dev
    node scripts/db/migrate.mjs dev
    node --test --test-concurrency=1 scripts/db/test/*.test.mjs
    npx tsc -b
    node scripts/db/import.mjs ~/agent-hq-backups/p1-2026-11-26 dev
    node scripts/db/proofs.mjs ~/agent-hq-backups/p1-2026-11-26
    node scripts/db/reports.mjs ~/agent-hq-backups/p1-2026-11-26

`npx tsc -b` is the real type check (`tsc --noEmit` checks nothing here). The speed test is described in `db/README.md`; make a new `perf` branch from `production` first.

Re-running the import puts the export's values back over the imported rows in `dev` (manual emails and links are protected) and rebuilds `follow_ups` whole. Once P2 writes to `dev`, do not re-run it without saying so.

## Decisions applied

All are in `dev` only. The live app has not changed.

- **97 merges.** 28 pairs where one row had an email, and 69 with no email on either row but the same Google place id in the same campaign. The row is kept, with `merged_into` set. Screens and counts must leave out rows where `merged_into` is set.
- Of the 69, the row with messages, touches, follow-up records or a Facebook-checked note was kept. Where neither had any, the row holding more was kept, else the older one. No pair was left over.
- **First-send step fix** for two leads whose first email bounced and whose delivered email was stored as step 2: the delivered one is now step 1 of 1, the bounced one is marked `is_duplicate`.
- **`decisions.json`** in the export folder holds the merges and step fixes; `import.mjs` applies only what is in it. `decide.mjs` wrote it and overwrites it. At P5, look at the new export's findings before running `decide.mjs`: the approval covered the rows seen on 26 November.

**Stop state** (`leads.stop_state`), first match wins:

1. `do_not_contact`: the flag, an opt-out reply, a spam complaint, or the same address as one of these.
2. `replied`: a reply from a real person (not a test, system message or bounce report), "they replied" marked by hand, or an email marked replied with no stored reply.
3. `bounced`: a real bounce (bounce event, bounce report or bounced contact entry) of the lead's **current** address. It stops email only.
4. `none`.

**A failed send is never a bounce.**

Other agreed rules: US holidays are only New Year's Day, Memorial Day, 4 July, Labor Day, Thanksgiving and the day after, Christmas Eve and Christmas Day, plus the blackout dates in the migration. Default US time zone is America/Chicago.

## Gotchas

- **DNS:** the home router refuses `*.neon.tech`. `env.mjs` looks those names up through 1.1.1.1 and 8.8.8.8, inside the scripts only. Do not change Mac network settings.
- **Certificate checking:** the `postgres` driver turns it off for `sslmode=require`, which Neon's strings use. `env.mjs` forces `rejectUnauthorized: true`.
- **Neon's default branch is `production`**, not `main`.
- **Public repo.** Stage exact paths, never `git add -A` (`spike/` is excluded only locally), and scan the staged diff before each commit.
- **Netlify:** end commits with `[skip netlify]`. No push to `main`, no deploys or previews. Never call `data.import` on live.
- **Contact keys:** the CLI export gave `+` back as a space in six addresses. The import restores it. Whether the live store's keys hold the space was not checked.
- **Follow-up dates** in `follow_ups` use the live app's rule, so they can fall on a holiday or weekend. `next_working_day` is not applied to them.
- **Latency from India:** about two round trips per query (about 450 ms); the database itself took under 1 ms. Netlify to Neon was not measured.

## Carry-overs for P2

1. **US postal address required = true**, through a new migration (`country_profiles.postal_address_required` is now `false` for US). Check the tests and `db/README.md` for anything that assumes `false`.
2. **Foreign keys** listed under "Left for P2" in `db/README.md`. Orphan rows exist and were all kept, so sort them first (see `orphans-and-clashes.md` in the reports).
3. **Save the reason for every failed send.** Today the email stays "drafted", the error is only shown on screen, and the activity log keeps just a count.
4. **Force certificate checking in the app's connection:** `ssl: { rejectUnauthorized: true }`.

Later, at the P5 switch (after 13 December): the Gemini key, service keys and agent keys must be typed in again in Settings; they were removed from the export. Import into `production` from a fresh export.

- **P5:** move `postgres` from devDependencies to dependencies before the switch (needs Lakshmi's approval).

---

# P2 progress (branch `rebuild/p2-data-layer`, from `rebuild/p1-database`)

Chunk 1 prompt: `~/Documents/ShiftForge HQ/p2-reports/p2-chunk1-prompt.md`. Plan: `p2-reports/chunk1-plan.md`.

| Item | State |
|---|---|
| 1. `CLAUDE.md` | done |
| 2. `tasks/p2-plan.md` | done (111 actions mapped; fix-list definitions missing locally) |
| 3. DB client (R8) | done: `netlify/functions/lib/db/client.ts`, test `scripts/db/test/db-client.test.mjs` (56/56 tests pass) |
| 4. Migrations 0008+ | done: 0008 (US postal address required), 0009 (outbox), 0010 (`purge_old_records`, not scheduled) applied to `dev`. R2: `emails.error` already exists. R10 skipped: orphans remain (see `db/README.md`) |
| 5. Equivalence harness (R13) | done: `scripts/db/equiv/`, test `scripts/db/test/equiv.test.mjs`; proof on `outreach.campaign.list`. Finding: 9 campaigns have no `any_trade`, imported as false, but the old code reads them as true (needs a decision) |
| Report `p2-reports/chunk1-report.md` | done |

**Chunk 1 is finished (27 Nov 2026).** 78/78 tests, `npx tsc -b` clean. Migrations 0001–0010 are on `dev`.

Decisions made 27 Nov (after the chunk 1 report):
1. `any_trade`: missing means true. Migration **0011** (applied to `dev`) sets the default to true and fixes the 9 campaigns from before 19 Nov; `transform.mjs` imports a missing value as true (for P5). Commit `d7f9b41`.
2. Fix list: `~/Documents/ShiftForge HQ/scope-reports/alcance-master-fix-list.md`. Every R1 item is placed in `tasks/p2-plan.md`, with a new chunk **5b** (message checks F35–F40). **F32** (flags before drafting) goes in chunk 4 with F33; its site facts stay in P4.
3. `DATA_BACKEND` switch kept as planned; the old code is removed about 2 weeks after P5.

Also noted: Neon's pooler ignores `statement_timeout` sent at connect, so use `withTx` / `timed` from `lib/db/client.ts`. `postgres` is still a devDependency; moving it needs approval.

Next: chunk 2 (campaign reads and writes), see `tasks/p2-plan.md`. Add each rewritten action as a case in `scripts/db/equiv/cases/`.

## Chunk 2: campaign reads and writes (27 Nov 2026)

Prompt `p2-reports/p2-chunk2-prompt.md`, plan `p2-reports/chunk2-plan.md` (approved with decisions), report `p2-reports/chunk2-report.md`.

| Step | Commit |
|---|---|
| 1. Tests and equivalence cases first (failing run saved in the report) | `b6bc8ff` |
| 2. Reads: `lib/sql/campaigns.ts` list / get / leads.count / S0, `lib/sql/area.ts` | `7ebe3a2` |
| 3. Writes: create / update / delete, job writers, F2 | `83c6443` |
| 4. `command.ts`: six guarded lines plus a helper (22 lines added); switch proof | `e91c8d3` |
| 5. README, handoff, report | (this commit) |

**Chunk 2 is finished.** 109/109 tests, `npx tsc -b` clean. No migration. Nothing on `production`, no netlify command, no dependency added.

Decisions (27 Nov): `active` = a running job, searching or sending, or unsent drafts. Delete stays as today (touches, follow-up settings, facts and links are left for R10). No migration. No Blobs hot-fix: the live F2 bug in `campaign.run` / `campaign.sync` stays until P5. After the report: delete also removes the campaign's `follow_ups` rows (worked-out data); `follow_up_state` stays.

**For chunk 4:** move `campaign.run` / `campaign.sync` (and `leads.add_test`, which also writes the whole campaign record) to `writeLeadsJob`, never a campaign-record write. **For chunk 8:** `follow_ups` is the P1 snapshot; the `followups_due` filter reads it until chunk 8 keeps it current.

Next: chunk 3 (Leads and Prospects), its own prompt.

## Chunk 3: Leads and Prospects (27 Nov 2026, run A)

Run prompt `p2-reports/p2-runs-prompt.md` (run A = chunks 3 and 4, no stop between plan and build). Plan `p2-reports/chunk3-plan.md`, report `p2-reports/chunk3-report.md`.

| Step | Commit |
|---|---|
| 1. Tests and cases first (failing run in `p2-reports/chunk3-failing-run.txt`) | `487b9f2` |
| 2–3. Reads and writes: `lib/sql/leads.ts`, `search.ts`, `leadrules.ts`; F16, F18, paging, search | `bcb76cb` |
| 4. `command.ts`: seven guarded lines, four new SQL-only cases, a helper (26 lines added); switch proof | `f700bb3` |
| 5. README, handoff, report | `ee91060` |

**Chunk 3 is finished.** 128/128 tests, `npx tsc -b` clean. No migration. Nothing on `production`, no netlify command, no dependency added, no file deleted.

Decisions I took (to review): copies of four private helpers in `leadrules.ts`; the SQL Prospects list does not re-check drafts on read (chunk 5); paging only with `limit`; new SQL-only actions for facts and global search; lead delete removes the lead's `follow_ups` rows; writes on a merged lead answer 404; lead records gain `stop_state`, Prospects rows `facts`.

Next: chunk 4 (add lead and lead finding), same run.

## Chunk 4: Add lead and lead finding (27 Nov 2026, run A)

Plan `p2-reports/chunk4-plan.md`, report `p2-reports/chunk4-report.md`.

| Step | Commit |
|---|---|
| 1. Tests, cases, harness `fetchRoutes` / `openPrivates` (failing run in `p2-reports/chunk4-failing-run.txt`) | `9b014fe` |
| 2. Migration **0012** (phone and place-id indexes), applied to `dev`; row counts unchanged | `e992da0` |
| 3. `fitflags.ts` (F32/F33), `addlead.ts` (A1) | `c2028be` |
| 4. `leadgen.ts` (run, sync, add_test, site check with F3, browser check); `fit_flags` on lead rows | `7ae6261` |
| 5. `command.ts`: seven guarded lines, `outreach.leads.add` (SQL only), helper `sqlLeadgenCase` (31 lines added); switch proof; README, handoff, report | (this commit) |

**Chunk 4 is finished; run A is finished.** Migrations 0001–0012 are on `dev`. Nothing on `production`, no netlify command, no dependency, no file deleted. The named-case list for F32/F33 is outside the repo: `~/agent-hq-backups/p2-named-cases.json`.

Decisions I took (to review): deps passed in from `command.ts`; the SQL sync doesn't refresh email statuses (chunks 6–7); a failed import rolls back whole; flags worked out on read (`fit_flags`), drafting must call `draftAllowed` (chunk 5); `has_answering_booking` uses today's site-check signals until P4; A1 never adds a duplicate (no "add anyway"); a site check runs inside the transaction (fetch time isn't limited by the per-statement timeout; the clean version fetches outside it).

**For chunk 5:** call `draftAllowed(lead)` before drafting; re-check drafts when the rules change (chunk 3 decision). Next: run B (chunks 5 and 5b), its own session.

## Run B (27 Nov 2026): chunk 4 flag fix, chunk 5, chunk 5b

**Flag fix first** (commit `bc04e1e`): `not_call_driven` 27 → 25 leads (general remodelers out, custom builders and design-build firms in, from Google's full category list and the owner's description too); `has_answering_booking` 52 → 14 (needs chat or a real answering service; "24/7" alone no longer counts). All 8 named cases still flagged.

## Chunk 5: Drafts (run B)

Plan `p2-reports/chunk5-plan.md`, report `p2-reports/chunk5-report.md`, failing run `p2-reports/chunk5-failing-run.txt`.

| Step | Commit |
|---|---|
| 1–4. Tests, `lib/sql/emailchecks.ts`, `lib/sql/emails.ts`, equivalence cases, timing script; `command.ts`: nine guarded lines and helper `sqlEmailCase` (28 lines added); switch proof; README, handoff | `12fa871` |

Decisions I took (to review): her own `create` is allowed on a flagged lead (writing it is her say-so), an agent's is refused; `create` refuses a do-not-contact lead; a failed row never blocks a new draft; `generate_one` / `generate` answer 501 on the SQL path until the P4 runners give them the AI writer; the `ai-background` worker is unchanged (P4), so the switch must not flip before P4.

**From now on, timings are reported two ways:** database time (`EXPLAIN ANALYZE`) and time from this Mac.

## Chunk 5b: Message checks (run B)

Plan `p2-reports/chunk5b-plan.md`, report `p2-reports/chunk5b-report.md`, failing run `p2-reports/chunk5b-failing-run.txt`. Lakshmi approved the edits to `lib/messagerules.ts` and `lib/angle.ts` (27 Nov).

- **F38** (`messagerules.ts`): "N Star <Name>" and the lead's own name are left out before the rating rule; "5-star" now counts as a rating. **F39** (`angle.ts`): sameness leaves out runs of 5+ words shared with the offer or examples; "busy service schedules" is not the assistant scheduling. **`RULES_VERSION` 4 → 5.** Both behave the same on the old path (listed in the switch proof as intended).
- **F35, F36, F37, F40**: new `lib/sql/messagechecks.ts`, run on every save by `codeCheckDraft` (SQL path only). A re-check now lifts a stale "code checks" block to "Check this" (SQL path only).
- **Switch proof harness:** `old-path.mjs` now loads every `netlify/functions/` file at the base commit, so `lib/` changes show up (they could not before).
- Named cases: message cases added to `~/agent-hq-backups/p2-named-cases.json` (outside the repo).

**Run B is finished.** Next: run C (chunks 6 and 7), its own session. **For chunk 8:** the F41 named case (social reviewer) is checked there, not in 5b. **For P4:** wire the AI writer into `lib/sql/emails.ts` (`deps.writeDraft`) and move `ai-background`; then `generate_one` / `generate` stop answering 501.

## Run C (28 Nov 2026): three fixes, chunk 6 (chunk 7 not started)

**Fixes first** (commit `bb7e285`): real names out of `tasks/p2-plan.md` and `tasks/tests-8b/dataquality.test.ts` (fix-list IDs, made-up names); `lib/angle.ts` catches "our team books jobs" again (the busy/team/crew exception is their schedule only), hit and near-miss tests; `scripts/db/recheck-dryrun.mjs`: no draft changes on the list-time re-check, a fresh check would move 18 of 87 Ready drafts to Check this (F35 recipient-domain 12, greeting-from-address 8). Full suite 230/230 in 41 min.

## Chunk 6: Sending and the plan (run C)

Plan `p2-reports/chunk6-plan.md`, report `p2-reports/chunk6-report.md`.

| Step | Commit |
|---|---|
| 1–3. Migration **0013** (`send_today`, `plan_send`), `lib/sql/send.ts`, `command.ts`: three guarded lines and helper `sqlSendCase` (26 lines added); switch proof | `3807061` |
| 4–5. Campaign status on `campaign_jobs`; migration **0014** (36 s → 30 ms); send tests, equivalence, timing script | `b789f50` |
| 6. README, handoff, report | (this commit) |

Migrations 0001–0014 are on `dev`. Nothing on `production`, no netlify command, no dependency, no file deleted, no real email or AgentMail call.

Decisions I took (to review): a failed row goes again only when named in `email_ids`; no answer from AgentMail leaves the row `sending` (never re-sent on its own); the daily limit stays a warning on `emails.send`, `plan_send` respects it; `send.plan` is read only; an AgentMail "failed" label is not a bounce on the SQL path; `last_send_at` in `campaigns.data`.

**Gotcha:** the campaign's status is the `campaign_jobs` row of kind `leads`; `campaigns` has no `status` column.

**Next: chunk 7 (replies and webhooks)**, not started: R4 (AgentMail signature, raw events 30 days), V8, D2, R12 (outbox), F31, F47; `lib/sql/replies.ts`, `lib/sql/webhooks.ts`, `webhook-receive.ts` (listed in `tasks/p2-plan.md` for chunk 7). Network stays blocked in every test.

## Chunk 7: Replies and webhooks (run C, 28 Nov 2026)

Plan `p2-reports/chunk7-plan.md`, report `p2-reports/chunk7-report.md`, failing run `p2-reports/chunk7-failing-run.txt`, timings `p2-reports/chunk7-timing/`, the 18 Ready drafts `p2-reports/chunk7-ready-drafts.md` (outside the repo: business names).

| Step | Commit |
|---|---|
| 1. Tests first (webhooks-sql, replies-sql, replies-equiv, switch proof chunk 7), harness bundles `webhook-receive.ts`, `recheck-list.mjs` | `0ba79aa` |
| 2–3. `lib/sql/webhooks.ts`, `replies.ts`, `outbox.ts`; `send.ts` F47 inbox; `command.ts` 13 guarded lines + `sqlReplyCase` (39 lines); `webhook-receive.ts` one guarded line + `sqlReceive` | `d0fb582` |
| 4. Suite speed-up (harness pool of 8, `pmap` for independent calls), README, handoff, lessons | `4c55116` |

**Suite:** 288 tests pass (two Neon connection resets passed on re-run), `npx tsc -b` clean. Same 28 files 41.1 → 30.1 min; whole suite now 34.6 min (`p2-reports/chunk7-timing/comparison.md`).

No migration (0001–0014 on `dev`). Nothing on `production`, no netlify command, no dependency, no file deleted, no real email or AgentMail call.

Decisions I took (to review): an AgentMail webhook with no signing secret refuses everything (fail closed: **set the secret with `webhook.set_secret` before P5**, from the AgentMail webhook's `secret`); a generic webhook still logs unsigned events but never applies them; a rejection is a failed send, not a bounce; one short FYI alert per opt-out/bounce/complaint (no daily summary); alerts go through the outbox, drained after commit, 3 tries; a person's reply sets `stop_state = 'replied'`; a delivery failure report counts as a bounce of the matched address; `webhook.delete` also removes its raw events; `reply.draft` 501 until P4; reply ties in the same second: later blob key first.

**For P4:** `outreach.reply.draft` on SQL (needs the AI writer). **For chunk 9:** the AgentMail key is still read from the service-config store (`sqlReplyCase`, `sqlReceive`). **Before P5:** save each AgentMail webhook's signing secret; run the F31 real alert test with Lakshmi.

**Next: run D (chunks 8 and 9)**, its own session.

## Run D (28 Nov 2026): chunk 8, chunk 9

Testing this run: quick tests for each chunk's area on the Mac; the full suite once at the end on InstaBox `shiftforge` (push, pull there, run, log copied to `p2-reports/`).

## Chunk 8: Follow-ups, social and touches (run D)

Plan `p2-reports/chunk8-plan.md`, report `p2-reports/chunk8-report.md`, failing run `p2-reports/chunk8-failing-run.txt`.

| Step | Commit |
|---|---|
| 1–4. Tests first; migration **0015** (F30 trigger, applied to `dev`: 3 steps skipped); `lib/sql/social.ts`, `lib/sql/followups.ts`; `command.ts` 17 guarded lines + `sqlSocialCase` (32 added, 0 removed) | `78516b7` |
| 5. README, handoff, report | (this commit) |

Migrations 0001–0015 on `dev`. Equivalence: followups.list 98 rows (40 × F10 roll), social.list 113 records, lead.touches 131 leads, 0 unexpected. `social.write`, `social.plan` and the batch actions answer 501 until P4.

Decisions I took (to review): `followups.list` rewrites `follow_ups` (sends and replies don't refresh it yet); a move onto a non-working day is kept with a warning; `followups.replied` sets `stop_state` (Undo restores); `social.delete` keeps sent steps; clearing do-not-contact doesn't un-skip social steps.

**For P4:** the social writer and planner call `socialStop(lead, channel)` (F30/F11) and `offerText` (F41).

## Chunk 9: Settings, keys and access (run D)

Plan `p2-reports/chunk9-plan.md`, report `p2-reports/chunk9-report.md`, failing run `p2-reports/chunk9-failing-run.txt`.

| Step | Commit |
|---|---|
| 1–4. Tests first; migration **0016** `access_keys` (applied to `dev`, keys only as hashes); `lib/sql/access.ts`, `lib/sql/settings.ts`; `command.ts` 46 added / 0 removed (scope check, 10 guarded cases, 2 SQL-only, guarded storage lines); `lib/auth.ts` 9 added / 0 removed; harness: random test key per run | `ad105e1` |
| 5. README, lessons | `c7e6b0d` |
| Switch-proof counter fix (test order; found on InstaBox) | `306080e` |

Migrations 0001–0016 on `dev`. Shown refused through the real handler on `dev`: a read-only key sending → 403, revoked → 401, unknown → 401.

Decisions I took (to review): new agent keys default to drafts; "send" also covers spending (lead finding, site and browser checks); master only for Settings, service keys, webhooks, keys, data moves and deleting whole campaigns or leads; an agent heartbeats only itself; on SQL Voice gets no Gemini key (R3; Voice goes in chunk 12).

**Run D full suite (InstaBox `shiftforge`):** 330/330 in 10 min 28 s at `306080e`, nothing skipped, `npx tsc -b` clean. Logs in `p2-reports/run-d-suite/`. The sandbox still holds the clone, `db/local/.env`, the export, the named-cases list and the logs.

**For P5:** make the master key again (`auth.bootstrap`) and each agent key (`agent.register` with a scope). Decide whether service keys are encrypted at rest (needs a Netlify secret). **For chunk 12 (X2):** Voice has no Gemini key on the SQL path.

**Run D is finished.**

## Run E (28 Nov 2026): chunk 10, chunk 11

Testing this run: every database test on InstaBox `shiftforge` (changed files copied with `instabox push`, never committed just to test); `tsc -b` on the Mac; the full suite once at the end on InstaBox. `instabox pull` hangs from this Mac: logs come back as text through `instabox exec` (bundle data URLs cut).

## Chunk 10: Forms, links and clicks (run E)

Plan `p2-reports/chunk10-plan.md`, report `p2-reports/chunk10-report.md`, failing run `p2-reports/chunk10-failing-run.txt`.

| Step | Commit |
|---|---|
| 1–4. Tests first; migration **0017** (applied to `dev`); `lib/sql/clicks.ts` (R7), `forms.ts` (A2), `links.ts` (A3); follow_ups refreshed after send / reply / bounce / complaint / form post; `command.ts` 29 added / 0 removed; `form-submit.ts` and `track-click.ts` one guarded line each | `2e5fce7` |
| 5. README, handoff, report | (this commit) |

Migrations 0001–0017 on `dev`. Shown refused on `dev` through the real handlers: a forged click token and an old token to another site (404, no redirect); a 6th form post in 10 min (429). Chunk 10's tests: 95/95 in 4 min 46 s on InstaBox.

Decisions I took (to review): R7 is a random token kept in `click_links` (no HMAC: the destination never comes from the token); "interested" is `leads.data.interested` and the lead is stopped as `replied`; spam-trap posts look like a success; rate limits 5/10 min per address and form, 20/h per address, 3/day per link; old April forms answer until chunk 12.

**For P3:** the page at `/form/<slug>?l=<token>` (and a `netlify.toml` redirect, with approval). **For chunk 12 (X8):** the old April forms and their one submission.

## Chunk 11: The Alcance client and the rest (run E)

Plan `p2-reports/chunk11-plan.md`, report `p2-reports/chunk11-report.md`, failing run `p2-reports/chunk11-failing-run.txt`.

| Step | Commit |
|---|---|
| 1–4. Tests first; migration **0018** `approvals` (applied to `dev`); `lib/alcance/client.ts` (C1, 17 functions + 2 stubs), `lib/alcance/approvals.ts`; `lib/sql/activity.ts`, `jobs.ts`, `analytics.ts`, `data.ts`; `command.ts` 35 added / 0 removed (8 guarded lines, `approval.create` master only) | `97e9333` |
| 5. README, handoff, reports, full suite | (this commit) |

Migrations 0001–0018 on `dev`. Shown refused: `send` without a covering `send_plan` approval (AgentMail never called), `markReady` without a `mark_ready` approval (draft unchanged), `data.export` of a table with keys or tokens, `data.import` on SQL.

Decisions I took (to review): an approval lists exact email ids, lasts 24 h and is used once; `switchToSocial` blocks the unsent email drafts; `stopLead` is do-not-contact with a reason; analytics `leads_imported` is the live count (old 301 vs SQL 576 in total); `data.import` never runs on SQL.

**For P3:** an Approve button on the send plan and on Check this (calls `approval.create`). **For P4:** the runners use `lib/alcance/client.ts`; `checkWebsite` is theirs. **For P6:** `sendToCrm` drains the outbox's `crm.*` rows.

**Run E full suite (InstaBox `shiftforge`):** 413/414 in 13 min 41 s at `97e9333`, nothing skipped, `npx tsc -b` clean. The one failure was a test-side flake in the chunk 11 switch proof (a fresh id with no digit was not masked); fixed, and the whole switch-proof file then passed 26/26. Logs in `p2-reports/run-e-suite/`.

**Run E is finished.** Run F (chunk 12, alone; ask before editing `netlify.toml` or deleting anything)**, its own session.

## Run F (28 Nov 2026): chunk 12, removals and final sweep

Plan `p2-reports/chunk12-plan.md`, report `p2-reports/chunk12-report.md`, failing run `p2-reports/chunk12-failing-run.txt`, P2 summary `p2-reports/p2-summary.md`.

| Step | Commit |
|---|---|
| 0. Archives outside the repo: `~/agent-hq-backups/p2-removals-2026-11-28/` (7 tasks, 5 voice calls, the page as a file, 2 forms, 1 submission; no Gemini key) | (not in git) |
| 1–4. Tests first; `lib/removed.ts` (23 actions → 410 "removed", both backends, after the key check); X2 Gemini key moves from the Voice copy to Settings; `page-serve.ts` and `/p/*` deleted (approved); X8 on SQL; migration **0019** drops the 7 old tables on `dev` (approved); P5 import skips them; D2; name sweep; `.gitignore`; `command.ts` 19 added / 307 removed (each range in the report) | `1773468` |
| 5. `health()` test fix, chunk 9 switch proof knows the X2 move, README, lessons, reports | (this commit) |

Migrations 0001–0019 on `dev`. Shown refused through the real handlers on Blobs and on `dev`: every removed action is 410 and writes nothing; no key → 401.

Decisions I took (to review): 410 with `code: "removed"` and `scope_id`; the Blobs form system stays until P5; Blobs `data.export` still lists the removed stores for one last export at P5; D2 keeps the health-check inbox name (AgentMail creates an inbox with it).

**Decided 28 Nov:** the real names in the batch 8 test files stay on `main` until the rebuild merges at P5; don't touch `main`, no history rewrite. **For P5:** they are on this branch too (`tasks/tests-8b/`, `tasks/tests-8c/`, the skill file; chunk 12 report §7), so replace or remove them here before the merge. **For you:** the scan helper's temp file (path in the report) needs deleting.

**For P5:** read the live Gemini key once before the export (it moves to Settings), archive the live Tasks / Voice / Pages / old forms stores again, then import.

**P2 is finished on this branch** (see `p2-reports/p2-summary.md` for what is left for P2b–P6).

---

# P2b: the hosted connector (branch `rebuild/p2b-connector`, from `rebuild/p2-data-layer` at `92f3344`)

Prompt `~/Documents/ShiftForge HQ/p2b-reports/p2b-prompt.md`, plan `p2b-reports/p2b-plan.md` (go 29 Nov, with the official MCP SDK; step 9 claude.ai-through-a-tunnel added by Lakshmi). Report `p2b-reports/p2b-report.md` at the end.

| Step | State |
|---|---|
| 1. `@modelcontextprotocol/sdk` 1.32.2 (approved; adds no audit finding: 15 before and after, all old); tests first: `connector-oauth`, `connector-tools`, `connector-approvals`, the P2b switch block; failing run `p2b-reports/p2b-failing-run.txt` (87 tests, 55 fail: no `lib/connector` yet) | done |
| 2–8. Migrations 0020 (OAuth tables) and 0021 (pending approvals) on `dev` (counts unchanged); `lib/connector/` (oauth, tools, requests, pages, http, history, agentmail, config); `mcp.ts`, `oauth.ts`, `approve.ts`; 7 redirects above `/*`; `useApproval` needs `approved`, tracks `done`; `client.getLead`; `connector.sessions.list/revoke` (master); connector tests 57/57 and switch proof + neighbours 68/68 on InstaBox | `546fa89` |
| 9. Full suite on InstaBox at `546fa89`: 493/494 in 17 min 5 s, `tsc -b` clean; the 1 failure was rows left by a run I stopped (access-sql re-run 8/8). Sign-in page warns against consent phishing (a link someone sent). README, lessons. Summary `p2b-reports/p2b-suite/suite-summary.txt` | (this commit) |
| 10. Local end-to-end with Lakshmi: done 29 Nov 06:23–07:2x (`p2b-reports/p2b-e2e-local.md`): sign-in by CIMD, today, search_leads, create_draft, send refused without approval, mark-ready and send approved on the page, send stopped at the AgentMail block (email unsent, approval used), revoke → 401. Added `lib/connector/db.ts` (retry only when never connected; 503 "try again" instead of a crash page) after a connect timeout crashed the sign-in page | (this commit) |
| 11. claude.ai through a temporary cloudflared tunnel (Lakshmi's step 9): done 07:30–08:19 UTC. claude.ai web and iPhone (typed and voice mode) used the connector; CIMD `claude.ai/oauth/mcp-oauth-client-metadata` accepted; send stopped at the AgentMail block; revoke → 401 + refresh refused; connector removed, tunnel stopped, `ALCANCE_PUBLIC_URL` line removed, test campaign/lead/fake key removed from `dev`. Finding fixed: the failed-send answer now says the approval is used up | `163122c` |
| 12. Report `p2b-reports/p2b-report.md`; final full suite at `163122c` 500/501 in 17 min 53 s, `tsc -b` clean (the 1: chunk11-equiv compared dev's newest History with the export; dev now holds today's real connector entries; the test now compares up to the export's newest entry, 3/3) | (this commit) |

**P2b is finished on this branch.** Lakshmi's decisions (29 Nov): 1a approve page sends no key by itself (done, `8d7d7ff`); 2 first-run race → P3; 3 SDK update later with her OK; 4 keep the `dev` master key; 5 keep `cloudflared` until P5; 6 a 30-second refresh grace (done, `8d7d7ff`, migration 0022 on `dev`). Full suite at `8d7d7ff`: 510/510 in 18 min 5 s on InstaBox, `tsc -b` clean. P5 list in the report, now also: merge the copied AgentMail helpers into one shared lib file.

InstaBox: the CLI is the npx-cache copy (`~/.npm/_npx/*/node_modules/instabox/cli/instabox-darwin-arm64`); the sandbox clone is on `rebuild/p2b-connector` at `92f3344` with the working files pushed on top (sync helper in the session scratchpad: pushes `git diff --name-only 92f3344` plus untracked files, never `db/local/`).

---

# P3: the screens (branch `rebuild/p3-screens`, from `rebuild/p2b-connector` at `df32652`)

Prompt `~/Documents/ShiftForge HQ/p3-reports/p3-runs-prompt.md`; plan `tasks/p3-plan.md` (every ID, files, actions, what is missing, what needs a decision). One run per session, then stop.

## Run G: foundation (30 Nov 2026)

Done: first-run key race; IBM Plex Sans and sizes; shared set `src/components/ui/` (no screen uses its button, input or table yet); seven-item menu, header search, Settings (General, Forms, History); title and favicon; overlapping `followups.list` duplicate-key 500 fixed (lock in `lib/sql/followups.ts`). Full suite at `ab789cc` on InstaBox: 533/533 in 18 min 13 s; `tsc -b` and `vite build` clean. Report `p3-reports/runG-report.md`, screenshots `p3-reports/runG-screens/`.

Run the screens: preview `alcance-dev` (`.claude/launch.json`, not committed; `env ALCANCE_KEY_FILE=<temp file> node scripts/ui/dev-app.mjs`, port 8888), then `node scripts/ui/shots.mjs <folder outside repo> <key file> today=/ ...`. If a run was killed: `node scripts/ui/dev-app.mjs --cleanup`.

Tests: `node --test scripts/ui/test/*.test.mjs`; full suite on InstaBox with `scripts/db/test/*.test.mjs scripts/ui/test/*.test.mjs`.

Fixed after the run, on Lakshmi's yes (30 Nov): `outreach.webhook.events` with `apply` needs the master key (SQL path; `access-sql` 9/9, `tsc -b` clean; full suite not re-run).

Waiting on Lakshmi: (answered 3 Dec) Archived = a button per campaign, migration OK; positive reply = Mark handled asks Interested / Not interested / Other, opt-outs, bounces, auto-replies counted automatically.

## Run H: Today, Outreach list, campaign page (3 Dec 2026)

Done at `99664e8` (pushed): `outreach.today` and `outreach.menu.counts` (read only, `lib/sql/today.ts`); Today screen with Approve button (only opens `/approve/<id>`) and alerts; Outreach list with search, filters, sort, Archive / Unarchive (migration 0023 `campaigns.archived_at`, applied on `dev`); campaign page tabs Leads / Emails / Social / Activity with search; `activity.list` takes `campaign_id`; Write email (A4, `emails.create`) and Write message (`outreach.social.create`, SQL only, saved as Check this); social blocks; menu badge on the cheap counts; `outreach.social.verify` is now a drafts action. Tests first (`runH-failing-run*.txt`); `today-sql.test.mjs` 27, UI 29; full suite on InstaBox 567/567 in 18 min 36 s at `99664e8`. Report `p3-reports/runH-report.md`, screens `p3-reports/runH-screens/`, briefs `p3-reports/runH-briefs/`.

Production-build timing: `npx vite build`, then `ALCANCE_KEY_FILE=... ALCANCE_STATIC_DIR=dist node scripts/ui/dev-app.mjs` (static server, API on 8888), then `shots.mjs`.

Archiving keeps a campaign's drafts out of `plan_send` (migration 0024, applied on `dev`). Open: the R10 placeholder campaign is not created (set `archived_at` when it is). Old campaign-page head still uses the old look above the tabs.

Next: run I (S4 Prospects, S5 Follow-ups, S0 search lists), in a new session.

## Run H fixes (4 Dec 2026)

Done at `5bed9f8` (pushed): archived campaigns refuse `outreach.emails.send` (409 `campaign_archived`); four Today tiles (`tiles` in `outreach.today`; "Emails ready to send" = `plan_send.eligible`); Outreach page: eight tiles from `outreach.stats` (read only), key banner names the missing key, old subtitle and Teach button removed; migration 0025 (`plan_send` skips test leads, adds `eligible`) applied on `dev`. Tests `runh-fixes.test.mjs` (db 13, ui 7). Full suite on InstaBox 587/587 before 0025, 587/588 after (send-sql test 5 expectation, fixed, file re-run 19/19; no third full run). Report `p3-reports/runH-fixes-report.md`, screens `runH-fixes-screens/`. Next: run I, in a new session. P5: apply 0025 to production.

## Run I: Lead tracker, reply sorting, Follow-ups (4 Dec 2026)

Done at `30b1d40` (pushed): Prospects became **Lead tracker** (`/leads`; `/prospects` redirects). `outreach.tracker.list` / `outreach.tracker.lead` (read only) and `outreach.lead.reply_status` (drafts scope) in `lib/sql/tracker.ts`: database filtering, one status per lead, offset paging, ids and all (export). Reply status in `leads.data` (`reply_status`, `check_back_on`) plus the existing stop columns; polite no's are opt-outs (`lib/replysort.ts`, used in `lib/sql/replies.ts`); changing a bounced lead's email to an unlisted address clears Bounced (`lib/sql/leads.ts`); `followCounts` in `lib/sql/today.ts` feeds the menu badge and Today; Check back rows on Follow-ups; `outreach.leads.add` takes `rows` and `dry_run` (Add lead preview). No migration. Baseline full suite 588/588 (36 min); final full suite result in `p3-reports/runI-report.md`. Report `p3-reports/runI-report.md`, screens `runI-screens/`.

`scripts/ui/shots.mjs` now takes `SHOTS_STORE` (JSON of localStorage values) and `SHOTS_CLICK` (button text to press), and keeps a side panel open for `?lead=` paths.

Next: run J (S6 Inbox Replies with "Mark handled" as the four reply-status buttons, S6b Sent, S7 Analytics: split replies into interested / not now / do not contact), new session.

**Run I full suite (InstaBox, at `30b1d40`):** 669/670 in 38 min 17 s. The 1 failure was a test pinned to the old social count (`today-sql` follow-ups due/overdue); the test now puts its social follow-up on a lead with no email left, 28/28.

## Run I fixes (4 Dec 2026)

Done at `7ca46de` and `1c108e2` (pushed): Follow-ups headings (Due now / Coming up, late line), the Social tab lists Ready first messages ("First message") so badge = Today tiles = tabs (`socialDueRows` in `lib/sql/today.ts`), Facebook filter as a choice (`facebook` request value), plain check-back date. No migration. Full suite on InstaBox 686/687 (the `social-equiv` test now allows the SQL-only First message rows; file re-run 3/3). Report `p3-reports/runI-fixes-report.md`, screens `runI-fixes-screens/`.



## Run J: Inbox, bounce reasons, Analytics, Follow-ups speed (4 Dec 2026)

Not committed yet (waiting for Lakshmi's go). Migration 0026 (`emails` and `contacts`: `bounce_type`, `bounce_sub_type`, `bounce_code`; `follow_ups.row jsonb`) applied on `dev` only; **production waits for P5**. Old bounces filled on `dev` with `scripts/db/backfill-bounces.mjs dev` (7 emails, 7 contacts; 6 bounced emails have no event left); `transform.mjs` does the same during the P5 import.

What changed: one waiting-reply reader (`lib/sql/replywaiting.ts`) feeds the menu badge, the Today tile and the Inbox count; `outreach.inbox.list` (filters, search, SQL only; `outreach.replies.list` untouched); Inbox page with the four reply-status buttons and a plain Reply box (confirm = `window.confirm`, same thread, original inbox; AI Draft reply hidden until P4); `lib/bounce.ts` plain reasons, saved from `message.bounced`, shown in the lead panel and tracker ("Bounced, mailbox full"); `outreach.analytics.overview` and the Analytics page; incremental `followups.list` (marker row `follow_ups_refresh` in `outreach_settings`); check-back date as "4 Mar 2027". The Inbox Sent tab (S6b) moves to "Later" (`alcance-v2-scope.md` §10).

Timings and the cause of the slow panel: `p3-reports/runJ-report.md`. Screens: `p3-reports/runJ-screens/`. `shots.mjs` gained `SHOTS_TYPE`, `SHOTS_CLICK2`, `SHOTS_SCROLL`, `SHOTS_VIEW`, `SHOTS_CALLS`.

Next: P3 runs left in `p3-runs-prompt.md`, then P5 (apply 0026 to production, import, panel speed).


## Run K (5 Dec 2026): STOPPED part-way, Neon transfer limit

**Stop reason:** the Neon project "alcance" had used 4.05 of 5 GB monthly network transfer (resets 1 Jan); at 5 GB the whole project, including `production`, is suspended. **No tests, scripts or screens against Neon until Lakshmi says so.**

**Done and pushed (branch `rebuild/p3-screens`):** Part 1 partly (output cap, phased runner with lanes, deadlock retry, stats counter); Part 2 (niche/area, refresh notices replies and contacts, read-only key check); Part 3 (Settings V1–V10); Part 4 (daily cleanup function); Part 6 (lost-master-key guide); Part 5 list written (`p3-reports/runK-removal-list.md`, nothing deleted, waiting for her yes). `tsc -b` and `vite build` clean.

**Suite timing so far:** k3 26 min (818/819, seed-perf failed under load); k4 35 min 35 s, 819/819 (settings lane serial 28 min was the bottleneck); target 15 min NOT met. Run k5 (settings lane 4 wide) was started on InstaBox before the stop and was in its first phase (rolled-back files only) when the stop came. I tried to stop it and the permission was denied, so it may still be running on InstaBox `shiftforge` (`~/k5`, `~/k5.out`). It needs stopping by Lakshmi's say-so (`pkill -f run-suite.mjs` on the box); first-phase files only roll back, but if it reached the serial phase, stopping part-way can leave committed rows.

**Not done:** Part 7 (screens light/dark at 1280 and 768 need the dev DB; two full suite runs; before/after table), `runK-report.md`, the deletion itself.
**Next:** wait for Lakshmi; consider a test-only cut in transfer (fewer round trips per test) or a separate Neon branch before any more full runs.

## Run K, continued: tests move to "alcance-test" (5 Dec 2026)
Brief: `p3-reports/runK-move-tests.md`. Done (no Neon used): guard `scripts/db/guard.mjs` (hash list of the old project's endpoint in `blocked-endpoints.json`, plus `db/local/.env` must say `DB_PROJECT=alcance-test`), wired into `env.mjs` (`localVar`, `urlFor`); test `runk-guard.test.mjs` (failing run `runK-failing-run-guard.txt`) and refusal shown on `check.mjs dev` against the old strings. Byte counter `scripts/db/test/bytes.mjs` (TLS bytes read per process, test `runk-bytes.test.mjs`), added up by `run-suite.mjs` (per file, 15 largest, total vs 150 MB budget).
**Waiting on Lakshmi:** type the alcance-test strings into `db/local/.env` (same variable names; `DEV_*` now means alcance-test) and add the line `DB_PROJECT=alcance-test`; same for the copy on InstaBox `shiftforge`. Then: migrations 0001–0026, import of the 26 Nov export, `backfill-bounces.mjs`, row counts; then budget cuts (one file, one lane at a time).

**alcance-test is loaded (5 Dec 2026).** Both machines pass the guard. Migrations 0001–0026 applied (26 rows in `schema_migrations`); 26 Nov export imported (checksum of all tables d6466a8c…); `backfill-bounces.mjs dev`: 6 bounced emails still without a reason (no raw bounce event kept for them), 0 new reasons found. Row counts now (no query to the old project): leads 683 (97 with `merged_into`), campaigns 25, emails 569, replies 20, follow_ups 98, activity 1,114, social_messages 337, 7 emails with a bounce type. These equal the import's own report and the "97 merges" decision above. The names `DEV_*` in `db/local/.env` now mean alcance-test.
Next: one-file and one-lane runs with the byte counter, cut the heavy readers, then at most two full suites.

## Run K finished (5 Dec 2026)
Report `p3-reports/runK-report.md`. Suite on alcance-test: 825/825, 76.3 MB, 29 min 52 s (target 15 min not met: lock waits in the settings lane); run 1 had 2 deadlocks from my empty-world helper, fixed by running those two files alone. Screens done (72). Waiting on Lakshmi: yes/no to delete the files in `runK-removal-list.md`; whether to attack the suite time (second free Neon project per lane, or stop writing the shared settings row in tests). No more full suite runs without asking (data allowance of alcance-test is 5 GB a month too).

## Run K: removals done (5 Dec 2026)
The 23 files in `runK-removal-list.md` are deleted (git history keeps them). `tsc -b` clean, `vite build` clean, UI tests 101/101. No full suite run for this change.

## Later list
- **Stop tests writing the shared settings row** (the settings lane of 22 files is the suite's long pole, about 18 min; this is what would get the full suite under 15 min). Alternative: one free Neon project per lane. Not now, Lakshmi's call, 5 Dec 2026.

# P4: runners, backup writer, last fixes (from 5 Dec 2026, branch `rebuild/p3-screens`)
Prompt `~/Documents/ShiftForge HQ/p4-reports/p4.md`; runner facts `runner-check-report.md`; plan `p4-plan.md` (written 5 Dec, **waiting for Lakshmi's go and her answers to its §6**). Nothing built, no migration, no outside call yet. Deadline: built and proven by 11 Dec; checkpoint 12 Dec. Order: A runner core, B wake chain (prove GitHub early, token expires ~12 Dec), C jobs, D Gemini writer, E no idle refreshing, F small fixes, G proof and report. Migrations proposed: 0027 `runner_jobs`, 0028 change number (sequence), 0029 `usage_daily`, 0030 `lead_screenshots`.

## P4 part A (5 Dec 2026): runner core
Done: migrations **0027** `runner_jobs` and **0028** change number (sequence `change_seq`, `change_number()`, statement triggers on leads, emails, replies, social_messages, lead_social_links, follow_up_state, outreach_settings, campaigns, campaign_jobs, runner_jobs) applied on alcance-test. `lib/sql/runnerjobs.ts` (enqueue with ids-only payload, claim with `skip locked`, progress, finish, fail, pause/resume, list, changeNumber), `runner/` (`log.ts` allow-list logger and `leaks` scanner, `run.ts` loop, `kinds.ts` with only `ping`, `main.mjs`, `mac.mjs` = the Mac command `node runner/mac.mjs`). Tests `p4-runner-core` 16/16, `p4-runner-race` 1/1 (serial); `tsc -b` clean. Failing run `p4-reports/p4-failing-run-a.txt`. Shown: the Mac command takes a `ping` job and stops. Decisions of Lakshmi (0029, 0030, keys, Gemini pause): plan §8. Note: the page must read the change number AFTER its load (followups.list writes while loading). Next: part B (needs her keys, below).

## P4 fixes after part A (5 Dec 2026)
Migration **0031** (applied on alcance-test): the change number moves only when rows really changed (one trigger per event with transition tables; updates compare whole rows; the `follow_ups_refresh` marker never counts). The marker write is skipped when its data is unchanged. Test `p4-change-number` 4/4 (serial; failing run `p4-reports/p4-failing-run-0031.txt`): opening Follow-ups twice, claim with nothing queued, no-op updates leave it alone; real insert/update/delete move it. Runner heartbeat: `touch()` + a timer in `runOnce` (every 60 s while a handler runs, `HEARTBEAT_MS`), a runner that lost its job stops writing and does not finish it; core tests 19/19, shown failing without the timer. **Part C rule:** handlers must never go 3 minutes without the beat (the timer covers it; long calls need no extra code).
Reading "add/take a job with nothing paused": the wake-up step alone moves nothing; the insert and the take are real changes of `runner_jobs` and do move it.

## P4 part B, app side (5 Dec 2026)
`lib/runnerwake.ts` (`startRunner`, `startRunnerNoWait`, `watchJobs`): InstaBox exec first (machine looked up by name `shiftforge`, runner started detached via `runner/local.mjs --by instabox`), GitHub dispatch of `runner.yml` at once when InstaBox says no, or after 2 min queued while the job is watched; one dispatch slot per job (update decides), failed dispatch retried after 2 more min; wake_state holds status numbers and times only. `runner/local.mjs` (db/local/.env), `runner/mac.mjs` uses it; `runner/main.mjs` refuses the old project's address on every runner. Workflow file `runner/github-workflow.yml` (copy into `runner-check` as `.github/workflows/runner.yml`). Tests `p4-runner-wake` 7/7 with a fake network (failing run `p4-reports/p4-failing-run-b.txt`); `tsc -b` clean. **Not yet:** wiring into `command.ts` (needs Lakshmi's yes: edits an existing app file; planned with the first real job kind in part C) and the three real proofs (each needs her yes). Keys: `db/local/.env` had no INSTABOX_API_KEY / GITHUB_DISPATCH_TOKEN / GITHUB_REPO yet (they are in `p4-reports/runner-check/.env`); she copies them. InstaBox clone is on an old branch: `git fetch && checkout rebuild/p3-screens` there before the proof (outside change, ask).

## P4 part B: job actions in command.ts (5 Dec 2026, Lakshmi's rules)
`outreach.runner.enqueue` (class **send**), `outreach.runner.jobs` and `outreach.runner.resume` (**drafts**); SQL backend only (501 on Blobs); `lib/sql/runneractions.ts`, `sqlRunnerCase` + one case block in `command.ts` (additions only). All need the normal key (no public action). Enqueue: known kinds only (`RUNNER_KINDS` here and `runner/kinds.ts` must match), ids-only payload, the same job twice is the same job, at most 50 waiting jobs, waits at most 8 s for the InstaBox call. **GitHub dispatch:** only a still-queued job, **once per job (a failed one is never repeated: it may have gone through)**, at most 10 an hour across all jobs. Tests `p4-runner-actions` 7/7 (serial; failing run `p4-failing-run-b2.txt`): through the real handler no key 401, unknown key 401, read-only 403 on all three, drafts key adding a job 403, nothing added by refused calls; send key 200. `access-sql` + `runk-access` 13/13, `backend-switch` 31/31, `tsc -b` clean.
Part B GitHub proof, first try (5 Dec): the dispatch answered 404 because the test repo holds the workflow as `.github/workflows/runner-check.yml` (name "runner"), not `runner.yml`. `GITHUB_WORKFLOW_FILE` (non-secret, in `db/local/.env`) now sets the file name; the default stays `runner.yml` (agent-hq at P5). That job's one dispatch slot is used (never repeated), so the proof runs again with a new job. InstaBox proof passed (job 12 s, taken_by instabox, log has ids/kinds/ms only).

## P4 part B is finished (5 Dec 2026)
Real proofs on alcance-test: Mac, InstaBox (job 12 s) and GitHub via `runner-check` (job 22 s, public log scanned clean). Report `p4-reports/partB-report.md`. Next: part C (jobs on the runners; fakes first, real Apify only with her yes), E (no idle refreshing), F (small fixes), D (Gemini writer). Keys for C/D (GEMINI_API_KEY, APIFY_TOKEN) are typed by her when the real proof of that part comes.

## P4 part C1: check all websites in a campaign (6 Dec 2026)
Job kind `site_check_campaign` (payload `campaign_id`): `runner/jobs/sitecheck.ts` calls `lib/sql/leadgen.ts` `checkSite` (the very function behind enrich_one) per lead with a website, one transaction each, progress per lead, resumable (leads checked since the job first started are skipped), a failing lead is counted and skipped, all failing = code `all_checks_failed`. `lib/sitecheckrun.ts` is a COPY of command.ts's private site-check code so a runner need not load the handler (P5: make command.ts import it and delete its copies); the Gemini owner fallback is a dependency, not wired yet (comes with part D: low-confidence owner guess, review only). `runner/ts-ext.mjs` + dynamic imports in `runner/main.mjs` (lib files import without ".ts"). Tests `p4-sitecheck-equiv` 5/5 (old command.ts vs copy on made-up sites: identical; the unloadable-site/certificate-probe branch compared as source text because the old-path harness refuses real https), `p4-sitecheck-job` 4/4 (failing run `p4-failing-run-c1.txt`). `RUNNER_KINDS` has the new kind.

## P4 part C2: re-check old drafts as a job (F44, 7 Dec 2026)
Job kind `recheck_drafts` (payload `campaign_id`): `runner/jobs/recheck.ts` runs `recheckStaleDrafts` in batches (one transaction per batch via `runner/tx.ts`), progress per batch, resumable. `emails.list` no longer re-checks on read (shows the stored verdict; list opens fast after a rules change). Read action `outreach.emails.recheck_status` (how many drafts are stale) in `runneractions.ts`, `access.ts` (read) and one case in `command.ts`. The send path still re-runs `codeCheckDraft` per draft, so a stale "Ready" cannot slip past a hard hit. `emails-equiv` runs the job's work before the list so old and new answers still match. Tests `p4-recheck-job` 6/6 (failing run `p4-failing-run-c2.txt`), `emails-sql`, `emails-equiv` 5/5, `tsc -b` clean. **Still to do (UI, part E/F):** banner on the campaign page that reads the status and enqueues `recheck_drafts`. Next: C3 (migration 0030 alter of `lead_screenshots`, `browser_check` job, cleanup), C4 (F32 flags).

## P4 part C3: browser check with screenshots (F42, 7 Dec 2026)
Migration **0030** applied on alcance-test (alters the old `lead_screenshots`: `status` ok/none/removed, `reason`, `removed_at`, jpeg nullable, ok rows <= 60 KB by a check). `lib/sql/screenshots.ts` (save <=60 KB else reason `too_big`; "none" never replaces a stored picture; `cleanupScreenshots`: removed 60 days after Do not contact, or after the last sent email/social with no reply; kept for any lead who replied, or with a next step due). `lead.screenshot.get` now returns `why` (site did not load / blocked / no website / picture failed / too big / not checked yet) or `removed` + `can_retake` ("Removed after 60 days"). Runner jobs `browser_check` (payload campaign_id, optional lead_id; same eligibility and cap as the app plan; resumable; fake-Apify tested) and `screenshot_cleanup`; `runner/apify.ts` reads only `APIFY_TOKEN`, header not URL, prints nothing. The page function now steps JPEG quality to <= 60 KB. The cleanup is queued by `runner/main.mjs` at start at most once per 24 h (no timer). Edited existing files: `lib/sql/leads.ts` (getter), `lib/sql/leadgen.ts` (`export` on writeSiteFields), `lib/browsercheck.ts` (60 KB steps). Tests `p4-browser-check` 15/15 (failing run `p4-failing-run-c3.txt`); `tsc -b` clean. The core "heartbeat took over" test failed once under a serial multi-file run and passes alone: timing flake, watch it. **Still to do:** lead-panel UI text/"Take again" button, `command.ts` guarded lines to enqueue are not needed (enqueue action already allows the kinds); real Apify proof needs her yes and `APIFY_TOKEN` in the three places; storage per 100 leads and Apify cost per page go in the report. Next: C4 (F32 flags).

## P4 part C4: site-facts flags (F32, 7 Dec 2026)
`lib/sitefacts.ts` (plain code, no AI): `locationsCount` ("N locations" text, or 3+ different street addresses), `answeringService` (answering service / AI or virtual receptionist / live agents; "24/7 emergency service" never counts), `templateBuilder` (small vendor list in the file, easy to extend). `lib/sitecheckrun.ts` `analyzeSite` stores `locations_count`, `answering_service`, `template_builder` (+ evidence) on `site_check`; a browser check keeps the plain check's values. `fitflags.ts`: template_site also from `template_builder`. Flag only: `draftAllowed` still refuses until "kept by me". Tests `p4-site-facts` 7/7 (failing run `p4-failing-run-c4.txt`), `fitflags`, `p4-sitecheck-equiv`, `p4-sitecheck-job` pass, `tsc -b` clean. **Known gap:** the app's own per-lead check (command.ts's copy of analyzeSite, used by enrich_one) does not produce these facts until P5 merges it with `lib/sitecheckrun.ts`; the runner's campaign check does. Part C done except real proofs and UI. Next: part D (Gemini writer) or E per plan order.

## P4 after part C: merge, flaky test, Apify proof prep (7 Dec 2026, Lakshmi's decisions)
1. **Merged now:** `command.ts` imports `lib/sitecheckrun.ts` (siteBase, noWebsiteFields, pickBestEmail, analyzeSite/checkLeadSite as thin wrappers adding the Gemini owner fallback); its private copies (fetchPage, siteBase, tlsProblem, analyzeSite, checkLeadSite, noWebsiteFields, pickBestEmail) are deleted. `p4-sitecheck-equiv` now compares against command.ts as it was at commit `5e0fadf` (`git show`, `openPrivates` got a `sourceText` option); a new test shows enrich_one's checkLeadSite produces the F32 facts and flags. leadgen-equiv, leadgen-sql, p4-sitecheck-job pass; `tsc -b` clean.
2. **Flaky heartbeat test fixed:** `runOnce` takes a test-only `schedule` option; the takeover test fires the beat by hand (no real timing); a second test shows a hand-fired beat refreshes a stale heartbeat. Serial multi-file run (browser-check, core, actions, recheck) passed 5 times in a row, 48/48 each.
3. **Apify proof prepared, not run:** `scripts/runner/prove-browser.mjs run <3 https sites>` / `clean`; `runner/local.mjs` now passes APIFY_TOKEN and GEMINI_API_KEY from `db/local/.env` to the runner (never the master key). Waiting for her "go" after the cost is stated; token goes only in InstaBox `.env` and `db/local/.env`.
4. UI items (Take again, recheck banner) go into part E.

## P4 fixes after the Apify proof (7 Dec 2026)
Real proof passed (`p4-reports/partC-apify-proof.md`): 3 public sites, job 84.6 s on InstaBox, 51-61 KB pictures, about 5.7 MB per 100 leads. Two fixes: (1) the page function shrinks a picture over 60 KB in steps (1280 wide at 5 qualities, then 1024, 800, 640 wide) and only an over-limit result at the smallest step ends as "too big"; test `p4-shot-shrink` 3/3 with a fake busy page (failing run `p4-failing-run-shot.txt`). (2) `scripts/runner/ibx-logscan.mjs` scanned the real InstaBox `~/runner.log` (4 event lines: ping x2, browser_check x2): leaks() flagged 0 lines. Next: part D (Gemini writer), then E, F, G.

## P4 part D1: Gemini backup writer, emails 1-4 (7 Dec 2026)
Plan `p4-reports/partD-plan.md`. `docs/writing-rules.md` (copy of v2) is read at run time. `lib/writer/`: `rules.ts` (loadRules, systemPrompt from the whole file, stepRow, proofLine), `gemini.ts` (REST client; key from `GEMINI_API_KEY` env, header not URL; errors are kinds/codes only; daily limit detected from 429 "PerDay"), `evidence.ts` (saved facts only; never rating/reviews; greeting "Hi <first name>," only for a confirmed owner), `checks.ts` (existing checkStep/checkSubject + new `offerHits`: email 1 recording, 2 "a number you can call", 3 "short recording ... answering as", 4 no offer), `write.ts` (write, check, ONE retry with the reasons, return either way). Runner job `write_email` (`runner/jobs/writer.ts`; payload campaign_id, lead_id, framework, optional step): loops the steps through the existing `generateOne` (same refusals: fit_flagged, do-not-contact; one draft per step; one transaction per email). Drafts are "Check this" with reason "Written by the backup writer", never Ready; a draft still bad after the retry is Blocked by the code checks. Daily limit -> `PauseJob(resumeAtFor())` ("Paused until tomorrow"; restarts when any job next starts; earlier emails kept; other jobs unaffected). `RUNNER_KINDS` has write_email, write_reply, write_social (the last two not built yet). `emails.ts` reviewFields got a `backup` flag (reason text only). Tests `p4-writer-email` 15/15 on a fake Gemini (failing run `p4-failing-run-d1.txt`), `tsc -b` clean. Found: the existing call-ask check hit the agreed proof line ("books a discussion call") until the checks were given the proof line from the rules file. A sub-agent call for mapping was blocked by a hook, so I mapped the code myself. Next: D2 reply drafts, D3 social, D4 parked fixes. Real Gemini draft needs her yes + GEMINI_API_KEY in db/local/.env and InstaBox .env.

## P4 part D2, D3, D4: reply drafts, social messages, parked fixes (7 Dec 2026)
**D2** job `write_reply` (payload reply_id): Gemini writes the two short parts (rules file in the prompt), code adds greeting, three call times (existing `proposeSlots`) and the booking link; one retry (banned words, length, any day/date/time named), then offending sentences are cut; stored on the reply as `data.reply_draft` (status "check", written_by gemini; the page reads it from the reply record); never sent. Refusals by code: settings_missing (booking link / time zone), opted_out, reply_empty. Tests `p4-writer-reply` 7/7 (failing run `p4-failing-run-d2.txt`).
**D3** job `write_social` (payload campaign_id, lead_id, channel, type first|follow_up_email|follow_up_channel|sequence): `lib/writer/social.ts` per part (first = no offer; follow-up = look back + proof line + the one recording offer; last = no offer), existing `checkStep` social rules + offer check, one retry; saved whole by `saveWrittenSocial` (new, in `lib/sql/social.ts`) as the record the page already reads: Check this / Blocked, never Ready; a record that exists is not written over; refusals: do_not_contact, replied, fit_flagged, no_channel_link. Daily limit pauses and saves nothing partial. Tests `p4-writer-social` 8/8 (failing run `p4-failing-run-d3.txt`).
**D4** parked fixes: social proof line vs reviewer conflict (checks now get the proof line from the rules file); broken follow-up openers (new hard check: email 2 and a social follow-up must refer back in one clause; failing run `p4-failing-run-d4.txt`); first-message checks (existing `pitch-in-first` plus the new offer-matches-step check); ratings never mentioned (not given to the writer, existing rating check applies); 4-step timeout (now a job, one email per transaction). **Not done:** old `follow_up_channel` records written under the pre-8c call rule: that is a change to stored drafts, so it needs Lakshmi's decision (re-check only, or rewrite).
All writer tests 31/31 together plus `social-sql` pass; `tsc -b` clean. Real Gemini draft: needs her yes and GEMINI_API_KEY in `db/local/.env` and the InstaBox `.env`.

## P4 decision 3 (7 Dec): wrong-offer check for every draft
- `codeCheckDraft` (lib/sql/emailchecks.ts) now also runs `offerHits` and `referBackHits` for four-step drafts, whoever wrote them. Flag is SOFT ("Check this"), not Blocked, because Settings can change the offer wording. RULES_VERSION 5 -> 6, so stale drafts are re-checked once.
- Test: scripts/db/test/p4-offer-check.test.mjs (email 2 offering a recording flagged, correct email 2 passes, no look-back flagged); failing run saved as p4-reports/p4-failing-run-offer.txt. Related files (emails-sql, emails-equiv, p4-recheck-job, p4-writer-*) 91/91 after one declared known difference in emails-equiv (rules_version number only).
- Old `follow_up_channel` records: re-check only, no rewrite. No new social re-check job: old unsent social drafts are checked by hand after go-live.

## P4 part D real proof (7 Dec): done
- One made-up lead on alcance-test, InstaBox, real Gemini (gemini-2.5-flash): write_email x4 steps + write_social (facebook follow_up_email), all "Check this", no retries. 5 Gemini calls total (4 emails + 1 social). Drafts + checks in p4-reports/partD-gemini-proof.md (address masked). Test lead deleted (0 rows left). InstaBox log scan clean. Script: scripts/runner/prove-writer.mjs (address from PROOF_EMAIL at run time).
- Social records now keep `gemini_calls`.
- NEXT: part E (screens, no idle refreshing).

## P4 (7 Dec): replies carry email 1's subject, "quick update" banned, auto re-check on page open
- AgentMail docs (reply endpoint, ReplyToMessageRequest): fields are labels, reply_to, to, cc, bcc, reply_all, text, html, attachments, headers. NO subject: a reply takes the thread's subject (email 1's). send.ts already sends none on step 2-4 (body = text + html only). Test send-sql "9z": a step 2 draft with another subject goes to /reply with no subject anywhere in the body.
- Writer: steps 2-4 are told "do not write a subject"; saved subject = email 1's whatever the model returns (also in the retry). generateOne (lib/sql/emails.ts) sets steps 2-4 of a four-step to email 1's subject for ANY writer (Claude's too). Old drafts already saved are not rewritten.
- checkSubject: "quick update" is a hard banned subject (exact subject only; the body rule is unchanged).
- Auto re-check: src/lib/autoRecheck.ts + CampaignDetail.tsx. On page open: one outreach.emails.recheck_status read; if stale drafts, ONE recheck_drafts job (server dedupes by payload; a module guard stops two at once), followed with outreach.runner.jobs every 3 s only while it runs (max 100 polls), line "Re-checking N drafts…", list reloads when done; failed/paused just stops. Tests: p4-auto-recheck (fake API + fake clock, 6). NOTE for part E: this adds 1 read per campaign page open; count it in calls-per-page.
- Tests: p4-reply-subject 3, send-sql, p4-writer-*, emails-sql, p4-recheck-job pass. emails-equiv "emails.list for every campaign" failed ONCE inside a long 5-file serial run, passed alone and as a whole file (twice); not reproduced, watch it in the final full run.

## P4 part E (8 Dec): no idle refreshing — core done
- New action `outreach.changes` -> {n} (read class; lib/sql/runneractions.ts, access.ts, command.ts). Test p4-changes-action.
- `src/lib/liveCore.ts` (pure, fake-clock testable) + `src/lib/useLive.ts` (React hook): load once; on tab return ONE change-number read, reload only if it moved; page data kept in memory (F28, max 60 entries); timer ONLY while a job runs (pollMs). Baseline number is read BEFORE the load (a write during the load = one extra reload, never a missed one). One change read is shared within 1.5 s (page + menu badges). Tests: p4-live (9, fake clock): idle 10 min = 0 calls, return = 1 call/no reload, change elsewhere = reload, running job polls then stops, memory first.
- Converted to useLive: Today, Analytics, Inbox (+ its campaign list), Forms, FormSubmissions, Outreach (one bundle: list+tiles+key banner), Prospects, FollowUps, CampaignDetail (bundle of 4 reads + settings read once), menu badges (useMenuCounts: also checks on page change), Settings > Connections cards, Country profiles. NOT converted (load once on open, no timers, own edit forms): Settings.tsx sections, Sections.tsx, History. usePolling.ts is now unused: left in place (deleting a file needs her yes).
- CampaignDetail: the once-a-minute AgentMail sync is GONE; the 8 s scrape sync runs only while status is "searching". Auto re-check looks at most once per 10 min per campaign.
- Calls per page measured with scripts/ui/shots.mjs --calls (fake clock for long timers, production build): before = p4-reports/e-calls-before.txt, after = e-calls-after.txt; navigation F28 check = e-nav-after.txt (--nav). Before: campaign page idle 10 min = 100 calls, Inbox 25, Analytics 15, Today 10, every page +5 (menu badges). After: 0 everywhere.
- Still to do in E: Take again / why no picture, writer queue buttons, job progress + Paused/Resume, email icon, screenshots.

## P4 part E (8 Dec): screens finished
- Email icon (coloured with the address in the tooltip, grey when none, red when bounced; click copies, tooltip says "Copied") in the same icon group in the Prospects table, campaign lead rows and the lead panel. `EmailIcon` in lib/leadInfo.tsx, pure state in lib/emailIcon.ts (test scripts/ui/test/p4-email-icon). Real mouse click checked in Chrome: clipboard held the address. Screenshots light/dark/768 in p4-reports/p4-screens/email-icon-*.png.
- Runner jobs on the screens: lib/runnerJobs.ts (queueJob, watchJob, jobText; pure, tests p4-runner-jobs-ui) + lib/useJob.ts. Buttons: Lead panel/site details "Take again" + the reason there is no picture (getter's why/removed/can_retake) -> browser_check {campaign_id, lead_id}; lead modal "Write with Gemini" -> write_email four-step; Inbox "Draft reply" -> write_reply (draft lands in the box, never sent); social write (lead modal and campaign button) -> write_social per channel page (max 10 leads per click); campaign "Check in browser" -> browser_check job. Each job is watched only while queued/running; paused shows "Paused until tomorrow (Gemini's daily limit)." + Resume.
- The old 501 texts (emails.generate_one, reply.draft, social AI actions) now tell agents to use outreach.runner.enqueue with the kind and ids.
- NOT done / for later: Settings.tsx sections and History are load-once pages not yet on useLive; Take again and job lines were not screenshotted (they need a job in flight); usePolling.ts unused, left (deleting a file needs her yes); `outreach.emails.generate` bulk and social.plan/batch still answer 501.
- Part F next: F24 warning, F29 usage card (+0029, needs her yes), Gemini card text, Replies tile count, P5 note.

## P4 part F (8 Dec): rebuild checks, F24, F3, F5 done; F4 waits for the SQL yes
- Test run before F: 8 Dec slow serial run (2 h) and a stopped Mac run led to F0/F0b: `npm run test:box` (InstaBox, background, `-- --read <log>`), `test:full` refuses on the Mac, `test:area -- files`. Real measured full suite on the box: side-by-side groups 4.6 min, lane-followups 1 min, lane-settings 17.8 min (slowest), files that commit rows about 14 min in all (7.2 + 6.9). About 32 min in total, 78.7 MB from Neon. The stop limit is set after lane-settings is looked at (part G).
- F1a (`b230b47`): Cal.com only for a real cal.com host (`(?<![a-z0-9-])(?:[a-z0-9-]+\.)?cal\.com/`), test `p4-rebuild-checks`.
- F1b (`7ddc36d`): subject limit is 3 words (was 2 by mistake: code said "fewer than 3", writing-rules.md always said 3 or fewer). `checkSubject` refuses more than 3, `tidySubject` keeps three, RULES_VERSION 7 (re-check of unsent drafts). `lib/prompts.ts` (old writer) still says "2-6 words": left alone, it belongs to the old path.
- F1c (`65ed976`): follow-ups count touches logged by hand (`touches.source = 'manual'`). The first step by hand starts the follow-ups; a later hand touch re-anchors the next due date; one that is the very moment of a sent step belongs to that step. LinkedIn keeps its own flow. record_hand and touch.delete refresh the lead's follow-ups. Tests: p4-rebuild-checks (pure), p4-hand-touches (SQL).
- F24: `outreach.lead.touches` returns `emails_running` (SQL only; same rule as socialDueRows); `SocialMessages` shows "Emails to this business are still running. Social comes after the emails." (warning, never a block). social-equiv lists the new field as an intended difference.
- F3: Gemini card summary has no Voice; Analytics step table ("Email 1 replied" etc.) counts an email as replied only with a person's reply (or no reply row at all), like the Replies tile. Still different: the tile counts replies, the table counts emails (a person replying twice is 2 in the tile, 1 in the table).
- F5: `src/lib/usePolling.ts` deleted.
- **For P5 (must not be forgotten):**
  1. The import must carry the hand-logged touches across: every `touches` row with `source = 'manual'` (date, channel, text), with its lead. Count them before and after the import and compare; follow-ups depend on them now.
  2. Recheck the delivered rate on live data (the Analytics tile and by-step table are worked out from email statuses).
  3. Every database step names the Neon PROJECT: the live app goes into the new project `alcance-live`; the old project `alcance` is never touched, not even to read (see the go-live runbook, part G).
- F4 (`d772f1b`, `9a7253e`): migration 0032 `usage_counts` APPLIED on alcance-test only (sharded counter; `usage_add(service, day, calls, bytes, source)`, day worked out in the app in the service's reset zone: Gemini America/Los_Angeles, others UTC). `lib/usage.ts` (countUsage), `lib/usageview.ts` (8 services as data, levels amber 80 / red 95, billing cycle), actions `outreach.usage.read` (read) and `outreach.usage.set_limit` (master), counting hooks (Gemini every request, Apify started runs, AgentMail sends, DeepSeek calls; a count never fails the work), card `src/pages/settings/UsageCard.tsx` at the top of Settings > History. Tests `p4-usage`, `p4-usage-view`, `p4-usage-actions`; area run on InstaBox at `9a7253e`: 79/79, 2 min 48 s, 0.5 MB.

## P4 status at close of 8-9 Dec: part F DONE, part G NEXT
Part F (F0-F5) is finished and pushed on `rebuild/p3-screens`. Part G, in order:
1. ONE full suite via `npm run test:box` (stop limit 42 min, expected about 32 min; bytes under 150 MB); read the log once.
2. Screenshots light and dark at 1280 and 768 into `~/Documents/ShiftForge HQ/p4-reports/p4-screens/`, including the usage card (not shot yet), the F24 warning, Take again / job lines.
3. Go-live runbook `p4-reports/golive-runbook.md`: command, expected time, how we know it worked, when to stop; every database step names the Neon PROJECT (`alcance-live`; old `alcance` never touched); rehearsed end to end on InstaBox / alcance-test before 13 Dec with each step's real time.
4. `p4-reports/p4-report.md`: every place each key lives, storage per 100 leads (about 5.7 MB), Apify cost per page, what moves to alcance-live at P5, anything hidden at the 12 Dec checkpoint; log scan per job kind; tsc, vite build, UI tests.
5. Ask Lakshmi before moving `postgres` to dependencies.
Deadlines: P4 proven by 11 Dec, checkpoint 12 Dec (anything not passing is hidden). Her actions: delete the old `p4-reports/runner-check/.env` copy; the GitHub token expires about 12 Dec.

Open items (not built or unresolved):
- Neon, Netlify, InstaBox, GitHub Actions rows show "check on the site" (no free usage read with the keys we hold). Free reads for Apify limits (`GET /v2/users/me/limits`) and DeepSeek balance (`GET /user/balance`) are not wired; her call.
- AgentMail default limit 100/day is the Free plan's published figure: she should confirm or set it on the card.
- lane-settings takes 17.8 min (22 files contend on shared settings rows); no cheap fix, decision with her. Stop limit stays 42 min.
- `connector-tools` 10 s read-tool limit flake (passes alone).
- Replies tile (a person's replies) vs the emails table count differently; not unified.
- Usage-card screenshots not taken.

## P4 part G (9 Dec 2026): DONE
Full suite on the box at `64b3509`: 1007/1009 in 32 min 51 s, 82.5 MB; the 2 (equivalence tests that pin old behaviour) fixed and re-run 22/22 (no second whole run). Changes: usage card (Apify free read, AgentMail 100/day + 3,000/month, no DeepSeek row), Replies tile = answered emails (one definition everywhere), connector read-tool test bounds statements, `--project alcance-test|alcance-live` on every database script (`db/local/.env.live`, marker must match, tests refuse live), `npm run test:box -- --rehearse` (scratch DATABASE in alcance-test, 42 s end to end: migrate 15 s, import 17 s). Runbook `p4-reports/golive-runbook.md`, report `p4-reports/p4-report.md`, screens `p4-reports/p4-screens/`. My first rehearsal try (scratch schema) re-imported the 26 Nov export onto alcance-test's own tables by mistake (counts unchanged). Waiting on Lakshmi: move `postgres` to dependencies (ask), Netlify/live-export commands at P5, create `alcance-live` and type `.env.live`, delete `p4-reports/runner-check/.env`, GitHub token expires ~12 Dec.

## 10 Dec 2026 (after part G)
`postgres` 4.1.1 (exact) moved to `dependencies` with Lakshmi's yes (sdk 1.32.2 was already there; audit 7 findings before and after, none from them). Runbook gained the freeze (last sends Fri 11 Dec, freeze from Sat 12 Dec, go-live Sun 13 Dec), a separate deploy step (15 credits, needs her go, stop rule), the old-address rule, the AgentMail catch-up step (script NOT written yet, only on her go) and the rollback cut-off (end of Sun 13 Dec). `p4-reports/uat-local-plan.md` waits for her go and her yes to one `netlify dev --offline`. `p4-reports/neon-connections-check.md`: nothing local points at the old project; Netlify env not checked (needs a netlify command).
10 Dec: `scripts/db/agentmail-catchup.mjs` (runbook step 13, read only) + test `p4-agentmail-catchup` against a fake AgentMail (4/4). Unproven: AgentMail's outcome labels (assumed), applying delivered/bounced (needs an export in lib/sql/webhooks.ts: ask first). Local UAT app running via preview `alcance-uat` (`.claude/launch.json`, git-ignored), key file in `~/.alcance-uat/key`; stop it and check no `p3-screens-` key is left when UAT ends; alcance-test is left as is (no re-import).

## 10 Dec: UAT round 1 fixes (commits f8e65d3..b6b5431 on rebuild/p3-screens)
Guard (test:area refuses scripts/db files on the Mac). 1 body checks on save/Ready + `recheck-social.mjs`; 2 Today tile "30 of 74"; 3 Analytics leaves out test leads/duplicates/archived; 4 Activity search + type; 5 old wording; 6 usage defaults ($5, 24th, "1 Jan 2027"); 7 `seed-demo-form.mjs`. 8 (401 before sign-in): reproduced, NOT changed, waiting for her decision. 9 follow-up dates: answered, NOT changed (moved dates are kept as typed; worked-out dates do skip weekends, holidays, blackouts). Full suite on the box started 07:44 UTC (log suite-20261209074421.log). Still to do after it: apply `recheck-social.mjs --apply` and `seed-demo-form.mjs` on alcance-test, rebuild, restart the UAT app, new key file.

10 Dec, UAT round 2: social drafts now get the same body checks as emails (rating, "I noticed", "your assistant", refer-back, new offer in the last message; rules version 9) on save and on verify; `recheck-social.mjs --apply` on alcance-test: 17 more Ready first messages (rating) and 22 earlier ("I noticed") became Check this; 11 first messages and 88 last messages stay Ready. 111 unsent social steps contain the old proof line "my agency" (text not changed, Lakshmi decides). Open: the backup writer's social prompt (socialseq.ts) still tells Gemini to state the rating in the first message, which the new check flags: needs her decision. Final full suite on the box started after this commit.

## 10 Dec, end of session (UAT rounds 1 and 2)
- UAT round 1 and 2 fixes are done and pushed on `rebuild/p3-screens`: body checks on every save and before Mark ready (emails and social: rating or reviews, "I noticed", "your assistant", wrong offer for the step, refer-back, new offer in the last message; rules version 10), Today "30 of 74", Analytics leaves out test leads, Campaign Activity search and filter, wording, usage card defaults, "Get your free demo" form script, social re-check script (`recheck-social.mjs`), social writer prompt on writing-rules v2, default proof line is the v2 one ("my own website"), old "my agency's website" drafts are flagged Check this (no script; fixed as they come up). Item 8 (401 before sign-in) left as is. Follow-up dates skip weekends but not blackout/holiday dates when hand-moved: her decision, unchanged.
- Last full suite on the box: 1029 of 1042. The 11 failures are UAT test data in alcance-test (a "UAT test" blackout on 15 Feb 2027, the extra UAT lead and email, and 39 social drafts moved to Check this by the re-check), not code. Area runs of every touched file pass.
- Next: UAT round 3, then re-import the 26 Nov export into alcance-test (it removes the UAT rows; re-run `recheck-social.mjs` and `seed-demo-form.mjs` after if wanted), then Lakshmi writes "final run" and one full suite runs on the box (`npm run test:box`, read once).
- Rule: UAT fixes get area tests only (`npm run test:box -- --area <files>`).

## 10 Dec: writing rules v3, UAT round 2 fixes (commits 34387e7, b7b203a)
- Writing rules v3: new proof line, one offer per step editable in Settings > Writing (`lib/offers.ts`, `offer_email1..3`, `offer_social`; `free_asset_*` no longer used), old website-chatbot wording is Check this, rules version 11, `docs/writing-rules.md` is v3 (made from v2 plus her stated changes: no v3 file was found). `recheck-social.mjs --apply` on alcance-test: 88 Ready looked at, 0 changed.
- UAT 2: every lead shows Facebook, Instagram and LinkedIn with a hand-typed page link and Write message; a hand-recorded Facebook or Instagram first message with no written run starts the follow-ups (no text, no Mark as sent: record the next one on the lead); Add lead has owner, city, note, source and "Manual leads" as the default campaign; Analytics sent no longer counts 4 sent emails kept from deleted leads (157 vs 153). "UAT test" blackout (15 Feb 2027) deleted from alcance-test.
- Tests: area runs on the box only (`p5-writing-v3`, `p5-uat2` and the touched files pass). Already failing before these changes (UAT rows in alcance-test; a re-import clears them): social-equiv `social.list` and `lead.touches`, emails-equiv `emails.list`, leads-equiv `leads.list` and `prospects.list`. No full suite run: waits for "final run".
- Latent, not changed: Outreach tiles leave out `clicked`/`complained` statuses; Analytics counts `failed`/`sending` as sent.
- Local UAT app running (preview `alcance-uat`), key file `~/.alcance-uat/key`. When UAT ends: stop it and check no `p3-screens-` key is left.

## 11 Dec: five small fixes (dc05b90..1ca3853 on rebuild/p3-screens)
1. Email 1 offer default is the whole closing line (an old saved "2-minute recording" counts as unsaved); a recording "for/as <a name>" in email 1 is flagged; rules version 12. On alcance-test all 47 unsent email 1 drafts lack the exact line, so they become Check this when re-checked.
2. docs/writing-rules.md is v3.1 from her four stated changes (no v3.1 file found on the Mac or in Drive: compare with her project's copy). The app has no clinic/med spa proof-line choice: it still uses the one Settings proof line for every trade.
3. Lead tracker status "All 4 emails sent, no reply".
4. Same Maps business twice in one campaign: no (test added; 0 same-campaign duplicates among live alcance-test leads, 97 merged). No database unique index.
5. `socialseq.ts` prompt = the rules file + output format; the social rules that lived only in code are now in section 5 ("How each social message is written": copy into her project's v3.1). The runner path `writer/social.ts` already sent the file; its length hints stay in code. Her decision (11 Dec): leave netlify.toml as it is. `socialseq.ts` is used only by the old Blobs path in command.ts; on Netlify that path needs `included_files = ["docs/writing-rules.md"]` in netlify.toml.
Area tests only, all on the box; the only failure left in the files run is emails-equiv `emails.list` (old UAT rows).

## 11 Dec: UAT round 4 (go-live fixes)
- A1 one social channel at a time: done (0fd0b39). Area test p6-uat4-social-order 8/8 on the box. Failing already on old code: social-equiv social.list and lead.touches, today-sql A4 "no page" refusal.
- A2: done (345ac4b). Screen test uat4-test-leads-label (Mac, no database).
- A3: done (af07d71). Personal form links: lead attached, Interested like the button, prefill, own thank-you. Scope does not say how a submission shows: Today 'Forms filled in' (7 days) + Inbox under Interested, her call. Area tests on the box; today-sql A4 refusal fails on old code too.
- A6: done (6e52b51). Only a run's first part (step 1), itself Ready, can be due; label from that part. Test copy before/after: badge 111/102, social tile 19/10 (Facebook 15/6), 9 'last' parts shown as first before, 0 after.
- A4: done (3baf213). Saved step offer counts as the yes/no offer; 'would it help' added; rules version 13 (unsent drafts are re-checked once). 149/149 on the box; screen test uat4-offer-ask. tracker-helpers 'Status and Social choices' fails on old code too.
- A5: done (2663d56). Hand-written social messages: v3 checks only (no 40-80 words, no 30-minute call), saved as first / follow-up / last from what was sent. No Gemini prompt changed; places still asking for a call are listed in the report. 101/102 on the box; the one failure (today-sql 'no page' refusal) is old.
- B3: done (3bf3e39). Rows on Today and Follow-ups open the lead panel on the draft (email step read-only, or social channel card).
- B4: approved by Lakshmi and committed. Grey tokens --fg2 and --muted, at least 7:1 on page, card and inset; screen test uat4-secondary-text.
- Email 2 offer names the AI receptionist (writing rules v3.2, rules version 14). Go-live: Lakshmi sets Settings > Writing > email 2 offer to the new line BEFORE opening campaigns. Report: p4-reports/email2-offer-report.md.
- 12 Dec (final run): UAT preview stopped; UAT rows removed from alcance-test (`scripts/db/uat-cleanup.mjs`, dry run first), 26 Nov export re-imported, `recheck-social --apply` (39 to Check this); counts match the 5 Dec import. Full suite on the box at `4e5365e`: 1100/1110 in 43 min 44 s, 82.7 MB, 10 failures in 6 files, none a product bug (old tests pinning old behaviour: sitecheck-equiv build, rules v3.1 string, today-sql "no page", tracker status values, social-equiv `reviewed_by`, emails-equiv rules). Nothing fixed. Report `p4-reports/final-run-report.md`. Settings on alcance-test are back to 26 Nov values (offers and proof line use the code defaults).

## 12 Dec: Sunday deploy batch (5fe4453..259c1f6, NOT merged, NOT deployed)
- A1: `INSTABOX_RUNNER_PROJECT` (alcance-test | alcance-live) with `INSTABOX_RUNNER_DIR`; alcance-live only from its own folder. A2: a runner takes queued jobs up to 25 or 20 minutes. A3: Apify / Gemini keys from Settings when the environment has none (`runner/keys.ts`). B1 "Test passed at"; B2 "Change signing secret".
- InstaBox: `/data/home/alcance-live` (main, npm ci done) with `db/local/.env.live` holding the marker and an EMPTY address. Done since (13 Dec): the address is filled in and the app is live at https://shiftforge-hq.netlify.app. Steps: `p4-reports/sunday-batch-report.md`.
- Area tests only: 52/52 on the box, screen test 4/4, tsc clean, two-job proof on alcance-test (`scripts/runner/prove-drain.mjs`). No full suite.

## 13 Dec: go-live fix batch (branch `rebuild/p3-screens`, base b793212; NOT merged, NOT deployed)
Plan: `p4-reports/batch-13dec-plan.md` (approved). Running report: `p4-reports/batch-13dec-report.md`. Area tests only: `npm run test:box -- --area <files>`; the full suite only on "final run".
- Step 1, old tests (016a238). Step 2, migration 0033 on alcance-test only (84d9fa0). Step 3, site checks (4d6bd7e). Step 4, owner / Keep anyway / domain warning, rules version 15 (eecf6ea). Step 5, connector drafts are four-step (2a24489, f5bece0).
- Waiting for Lakshmi's go AFTER the deploy: `node scripts/db/fix-connector-oneoff.mjs --project alcance-live --apply` (dry run first). Migration 0033 is also needed on alcance-live at deploy.
- Step 6 (b9e2d4e..a746830): Generate, Review and Resume are runner jobs; the reviewer is `lib/writer/review.ts`; models from Settings. Step 7 (a3ab7ac): Check websites and lead import are jobs.
- Added by Lakshmi: item 39 (tracker "not checked" column and filter), build in step 12; text is in the report.
- Step 8 (0f4d5bf): InstaBox, GitHub at 2 min, Netlify at 5 min (`runner-watch-background`, `runner-run-background`, `runner/netlify.ts`). 189/189.
- Step 9 (b4ce69c): get_drafts, list_campaign_leads, save_drafts, save_social_draft, add_lead test. 92/92.
- Step 10 (d06dfdf): `mark_ready` and `send_emails` (gate in `lib/alcance/sendgate.ts`); the four approval tools are gone. Test leads can't be sent from the connector.
- Step 11 (e9df056): writing rules v3.4; email 1 and first messages open from a saved fact (warning only). Rules version not bumped.
- Step 12 (e8efc4f): items 23, 24, 25, 27, 29, 30, 32, 39. Fixed a step 6 regression in `src/lib/api.ts` (7 `api-keyrace` tests).
- Step 13 (af268fa): items 33a to 33e. Item 37: go-live runbook text (address, rollback by publishing the previous deploy, InstaBox env file).
- Next: `npx tsc -b` and `netlify build --offline --context production` on the Mac, then stop. No merge, no deploy. Full suite only on "final run".
- 13/14 Dec, the first final run did not finish: InstaBox paused it (idle 30 minutes, even with the suite running). Fixed: `test:box` takes a one-hour activity lease (`scripts/db/boxlease.mjs`; the free plan also pauses after 120 minutes running, so a full run needs 70 left); the runner lists each file's time; `emails-equiv` declares the saved-fact warning; `forms-sql` cleans its activity entry. Then the full suite again.
- 14 Dec: final run passed at `d4eba1a`: 1,239/1,239 in 44 min 31 s, 84.2 MB. Next is Lakshmi's call: merge and deploy (see "At deploy" in the batch report: migration 0033 on alcance-live first). Nothing merged or deployed.

## 18 Dec batch (branch `rebuild/batch-18dec`, base 7bfc245; NOT merged, NOT deployed)
Plan and decisions: `p4-reports/batch-18dec-plan.md` (section 7 = Lakshmi's "go"). Order: group 1 (30, 27, 14, 13, 12, 28), then 19 31 20, 26 25 15 16, connector reads 1 2 33, connector changes 3-10, screens 11 34 17 22-24, redesign 21, full suite + report. Tests first; database tests on the box (`npm run test:box -- --area <files>`).
- D15: InstaBox refuses a lease over 3600 s, so item 28 uses 60 minutes, not 90.
- Item 30 done: writing rules v3.5. No code blocks or warns on the gap between emails.
- Items 27, 14, 13, 12, 28 built (one commit each). Group 1 failing run saved: `p4-reports/batch-18dec-failing-group1.txt`.
- Group 1 passed on the box (125/126; the one failure was the intended item 12 difference, now declared).
- Items 19, 31, 20 built. Migration 0034 applied to alcance-test only (alcance-live needs it at go-live).

Group 3 built: items 26, 25 (RULES_VERSION 16, two new Settings proof lines), 15 (lib/maildomain.ts), 16 (status "finished"; all_4_no_reply filter still lists everyone after email 4; runh-fixes tile test did not need to change). Box run for group 3 still to do. Next: group 4 (items 1, 2, 33).

Group 2 box run (suite-20261218122333): 238 tests, 237 pass; the 1 failure was a test field name, fixed (ccae4ad) and re-run locally.
Groups 4, 5, 6 built (items 1-11, 17, 22-24, 26, 33, 34). A full-suite run on commit 19653e6 is in ~/suite-20261218125636.log on the box (read with `npm run test:box -- --read suite-20261218125636.log`; `--help` is not a flag of test:box and starts a run).
Item 21 built (1e5a78e): src/lib/leadCard.ts (one chip, town, gap line), campaign lead cards and "…" menu redesigned, sticky search on the campaign lead list and Lead tracker.
19 Dec: the full suite passes on 66ca33f (1304/1304, 51 min 16 s). Report: `p4-reports/batch-18dec-report.md`.
19 Dec go-live: 0034 applied to alcance-live, merged to main (aed5e60), published. Health ok, counts unchanged.
Still open: InstaBox `~/alcance-live` at 7bfc245 until a job wakes it (or pull); one live call of each new read tool.
