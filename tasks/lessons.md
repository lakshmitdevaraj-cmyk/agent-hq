# Lessons

- **Background jobs and Blobs reads (batch 6 live test):** the page records a job and immediately calls the background function; Blobs reads are eventually consistent, so the function may not see the job yet. A background job must wait/retry for its own job record (`waitForJob`) and must not clobber its progress with a stale read (`jobMemo`). Never "return quietly" when the record is missing on the first read.
- **Apify actors: read the actor's real input schema** (`GET /v2/acts/<actor>/builds/default`) before choosing fields. playwright-scraper waits for `networkidle` by default, which never happens on sites with chat widgets/trackers; use `waitUntil: "domcontentloaded"` plus a short in-page wait. Field names matter (`maxPagesPerCrawl`, not `maxRequestsPerCrawl`).
- **Show failures where the user looks:** record the external run's status, message and last error lines on the job so the banner explains a failure without opening the vendor console.
- **Test leads named after real businesses:** the greeting helper treated a test lead's name as a person's name. The code (not the model) decides the greeting; only a confirmed owner counts.
- **Uncertain facts must not leak into the pitch:** when a gap is unknown, the fallback pitches phone calls only; code check rejects chat/website wording.
- **Prove an external-service fix locally when the key is not available:** replay the same navigation in real Chromium (playwright-core + cached Chrome) and run the same detectors on the output.
- **Same-looking emails are a data problem, not a wording problem:** a reviewer that flags "too similar" is right. Give the writer real, saved, business-specific details (from the site and Google), make the opening use one, and check it in code; never loosen the similarity check.
- **A weak model makes the code checks look broken:** when a draft model keeps failing the same check, say so and test with the stronger model; do not weaken the check. Local runs on a free key can run out of daily quota, so switch the reviewer model only for the local test and say so.
- **Rewrite budget (batch 8 plan review):** at most ONE rewrite per draft or message in total (a writer retry after a code check or a reviewer rewrite, never both). Loops waste free-tier Gemini; after that one rewrite it becomes "Check this".
- **Social messages follow the email skip rules**, and show "Emailed on <date>" next to the buttons so the user can see a lead already got an email.
- **A test harness must run the current build:** rebuild the esbuild bundle before every run (esbuild is only found when the build script sits inside the project folder), or edits look like they changed nothing.
- **Short messages may share the offer sentence:** do not compare social messages with each other for 8+ repeated words (the plain offer sentence repeats naturally); only compare with the offer and the worked examples, and ignore the call-to-action sentence.
- **Check website facts against the real sites, not just the spec (batch 8 review):** a viewport with `initial-scale=1` and no fixed width is mobile friendly (Duda); iPhone Safari auto-links plain phone numbers, so "not tappable" must not be pitched unless `format-detection telephone=no` is set. Test each new fact on two or three real sites before trusting it.
- **Sameness checks must ignore true shared descriptions:** between emails of one campaign the limit is 12 words and plain descriptions of the service (answers calls and messages, takes the details, sends them to you) are ignored; copying from the offer or the examples stays at 8.
- **Every reviewer gets the same offer text:** the social reviewer was not given SENDER_OFFER and blocked calls as "not offered". Any new reviewer payload must carry the offer, and the "unoffered feature" rule must say what the offer really covers (calls and website messages).
- **Words are not claims:** "scheduling" must only fail when the assistant is said to schedule, book, dispatch, quote or take payments, not on "busy schedule".
- **Message timing matters:** a LinkedIn connection note is sent before they accept, so it can never thank them for accepting.
- **Never click a real download button while testing in the browser pane (batch 8):** it opens the user's macOS "Save As" dialog and can save test data into their Downloads. Check CSV content by calling the CSV builder in code (or intercept before any click), never by pressing "Export CSV".
- **Licensed third-party material never goes into this public repo (batch 8c):** the coach's packs are under a personal-use licence (no redistribution, no publishing). Read them only to understand the method; write our own rules, prompt wording and banned-phrase list from the principles, and never use the coach's or the tool's name in code, UI or docs. The framework is called "Alcance 3-step". Report that nothing was copied.
- **Apply a naming or licence rule to the plan file too (batch 8c):** the plan I wrote still used the third party's name for files, ids and prompts after the licence message; it was rejected until the names were own (messagerules, "three-step", THREE_STEP_REVIEW_PROMPT). Before presenting a plan, grep the plan text for every name the user has ruled out.
- **Check a pure function's day/time wrap-around with a far-apart pair (batch 8c):** the reply-slot helper accepted 12:00 in Texas because 23:30 in India has hour 23 and the end time wrapped to hour 0. Compare minutes-of-day, not hours, and test sender and prospect zones that do not overlap.

## 22 Nov (batch 8c, owner review)
- Test on what the real writer produces, never only on hand-made fixtures. Fixtures used a framework id and email count the real writer did not use ("three-step" vs the saved id), so threading, follow-up and send tests passed on data that never occurs. Use ONE framework id everywhere and run the send/follow-up tests on drafts the real writer just saved.
- A fact about the sender must stay inside the Settings proof line ("built on my own website"). The writer drifted to "my own home-services business", which is false. Facts about the sender get a code check (false-business-claim, proof-drift), not only a prompt line.
- Anything that can be decided by looking at the text (does it end with a yes/no offer, is it the last email, length) is a code check; the AI reviewer is told not to judge it and its remarks about it are dropped when the code already found the answer.
- When a re-count differs from an earlier number (19 vs 18 newly hidden), say so and say why, do not quietly replace it.
- tsc: the root tsconfig has "files": [] so `tsc --noEmit` checks NOTHING. Typecheck with `npx tsc -b` (what `npm run build` runs). 22 Nov: earlier "tsc exit 0" claims for batch 8c used the empty one.

## 26 Nov (P1 database, plan review)
- A send that "failed" (API or network error) is not a bounce. Only a real bounce (bounce event, bounce report, bounced/ contact entry) stops email; list failed sends with their error for the owner to decide.
- US holidays for this audience are the days home-service offices are really closed (New Year's Day, Memorial Day, 4 July, Labor Day, Thanksgiving and the day after, Christmas Eve, Christmas Day), not the federal list.

## 27 Nov (P2 chunk 1, plan review)
- Retention rules must name every kind the scope lists: "webhook received" History entries (activity, category system, details.event_id) keep 30 days, not the 90 days of other system entries. Check how each kind is really logged before writing a purge.
- Any harness that runs the old app code must block all network access (fetch, http/https, the Gemini client) and prove a call is refused, so tests can never reach Gemini, AgentMail or Apify.
- Plans and reports are saved as files in ~/Documents/ShiftForge HQ/pN-reports/ (e.g. chunk1-plan.md), never only shown in chat.

## 27 Nov (P2 chunk 2, planning)
- Chunk plans don't use plan mode: plan mode could only write its own file, so the plan never reached p2-reports/. Write `chunkN-plan.md` to the reports folder first, then stop and wait for the go.

## 27 Nov (P2 chunk 4, report review)
- `not_call_driven` covers custom builders and design-build firms (plus shops, suppliers, wholesale, rentals), never general remodelers. Catch the builder side from Google's full category list or the owner's description too, not only the main category (a named case had main category "Remodeler", with "Custom home builder" and "design-build firm" only in the raw data).
- `has_answering_booking` needs a booking tool AND a real answering service or chat widget. "24/7" or "24/7 emergency service" on the site is not an answering service. When a rule is approximate, check what each signal really means before counting it.
- Report timings two ways from now on: the database's own time (`EXPLAIN ANALYZE`) and the time measured from this Mac.
- Named cases from the fix list are real leads: never copy their names, first names or email domains into code, comments or test fixtures (run B caught three before commit). Make up names for fixtures, and keep the real ones only in `~/agent-hq-backups/p2-named-cases.json`.

## 28 Nov (P2 run C, start)
- Real prospect names also hide in plan files and older test fixtures (`tasks/p2-plan.md`, `tasks/tests-8b/`), not only in new code. Before a commit, grep every changed file for the named cases; use fix-list IDs in docs and made-up names (and made-up towns) in fixtures.
- An exception to a claim check must not swallow the claim itself: "busy/team/crew" before "books" is their schedule only when "our"/"we" is not the one doing it ("our team books jobs" is still a scheduling claim). Every exception gets a hit test that names "our"/"we" as the subject.
- Check table columns before writing SQL against them: `campaigns` has no `status` (it is the `campaign_jobs` row of kind `leads`). Write the tests first; they caught it.
- A SQL function that calls settings helpers or `next_working_day` per row is slow (36 s at 6,000 emails): work those out once per call (plpgsql variables), then time it at the target size.

## 28 Nov (P2 run C, chunk 7 start)
- Tests first is a rule in every chunk, not only when there is time: write the tests, run them, and save the failing run to `p2-reports/chunkN-failing-run.txt` before any code. It was skipped in chunks 5b and 6.
- A slow suite is a bug to fix, not a cost to report: the full suite took 41 min because equivalence tests made one Neon call after another (about 225 ms a round trip from India) on a pool of 2. Run independent calls side by side (the harness's own pool and `pmap`), and while building run only the area's files and that chunk's switch-proof block; the whole suite once at the end of the run.

## 28 Nov (P2 run D, chunks 8 and 9)
- `compare()` paths are written without `$` (`body.data`, not `$.body.data`); only the root is `"$"`. A wrong `unordered` path silently does nothing, and a test passes only while the order happens to match. Check an option works by seeing it change a result.
- Moving the key check into the database changes every SQL-mode handler test: they now reach the database first, so "answers 501 before any database call" stops being true. Tests that run the real handler need a key there: the harness registers a random key per run (never a fixed key in a public repo) and removes it on exit.
- A failing assertion can print a whole old answer, with real business names, into a saved report. Cut assertion messages to a few characters wherever they quote an answer from the export.

## 28 Nov (P2 run E)
- The context-mode hook rewrites every Agent call: re-send the hook's version exactly, and it drops `run_in_background`, so a background call only goes through when re-sent without it. Three tries, then do the work in the main session.
- `jsonb` stores object keys in its own order: compare JSON from Postgres with sorted keys, and never let an equivalence assertion print a real submission or lead.

## 28 Nov (P2 run F, chunk 12)
- Before renaming a label, check whether code also uses it to look something up or create something (Lakshmi, D2): the health-check inbox name is the display name AgentMail gets when an inbox is created, so it stays; only the comment and the subject changed.
- Repeat of the run E lesson: a new equivalence test used `deepEqual(list, [])` and its failure printed a real submission into the saved failing run (caught and cut before anything was committed). Assert counts on anything read from the export, and grep a saved run for `@` and digits before keeping it. Proposed as a check (a scan of `p2-reports/*-run*.txt` before saving).
- A copy-to-sandbox script must also delete what the Mac deleted: check `git status` on the sandbox before trusting a run there.
- Fake keys in tests must not look real (Lakshmi, after GitHub's secret scanner flagged `AIzaMadeUp…` values in `removals.test.mjs`): use plain values like `TEST-ONLY-not-a-gemini-key-1` for every service, never a real key's prefix or shape. A test that has to check key-shaped text (the debug-log masking) builds it from pieces at run time, so no key-shaped literal is ever in a file.

## 29 Nov (P2b)
- Stopping a test run part-way can leave committed rows from the real-handler tests (they clean up in `finally`, which a killed process never reaches): the next full suite then fails on a duplicate key. Never stop a run that writes to `dev` to restart it; if one was stopped, check for its rows (`a9-handler-*`, `equiv-harness-*`, `d11h-*`) before the next run. Also check out a commit on the sandbox with `git fetch origin <branch> && git checkout -B <branch> FETCH_HEAD` (its clone tracks one branch only).
- The fixture's fake AgentMail refuses any address that is not a made-up `.test` one, so a test plan that picks up real `dev` drafts (a missing `campaign_id`) fails on the stub instead of printing real addresses into a failing assertion.

## 30 Nov (P3 run G)
- A new test must not commit on `dev` to reproduce a race (auto mode refused it as destructive): prove the statement order with a fake `q`, and say in the report that a real two-connection run was not done.
- `app.css` forces `position: relative` on every `.overflow-auto` / `.overflow-y-auto` box: a floating panel needs one div that is `absolute` and another inside that scrolls. Only a screenshot showed it.
- Screens make calls side by side that the old tests never did (menu badge plus page): watch the screen proof for 500s, not only for exceptions.

## 3 Dec (P3 run H)
- A new test that reads shared `dev` data must not assume its rows come first: the send plan has a daily room and the social list a cap, so old real drafts crowded out the fixture. Give fixtures an old `created_at` (plan order) or sort newest first, and compare against a before-count.
- The Agent hook rewrites every call and wants it re-sent: put the full brief in a file under `p3-reports/runH-briefs/` and send a one-line prompt that points at it, so each retry is cheap.
- Sub-agents say "tsc clean, build ok" but never see the screen: open every screen they built in the screen proof before accepting (this run found only a trailing comma, but the check is what makes it safe).

## 4 Dec (P3 run H fixes)
- Cutting a list after a capped query loses slots: filtering test leads out of `plan_send`'s result left the room short, and a before/after count on shared `dev` came out -1. Filter inside the SQL function (migration), and when a rule changes a function's behaviour, grep the older tests for the behaviour they pinned (send-sql test 5) before the full suite finds it.
- Do not apply a migration while a full suite is running against the same `dev`: wait for it, or the suite tests a moving target.

## 4 Dec (P3 run I)
- A test that searches shared `dev` data by a short text ("ri-c") also matches real leads: search for a text only the fixture can contain ("sample ri-c"), and filter by the fixture's campaign.
- A filter the database cannot compute (the app's own "not a fit" is code) is worked out once from a slim read and passed to the query as ids, cached a short time; tests run without the cache, or a fixture would be served stale.
- The screen script's Escape key (to close a first-visit pop-up) also closes a side panel opened by address: skip it for `?lead=` paths.
- Two Sonnet sub-agents (page, Follow-ups) built to a brief file in one go with `tsc` and `vite build` clean; the screens still needed two fixes (column widths hid the Gap column; the tab title). Open every screen before accepting.

## 4 Dec (P3 run I fixes)
- A number shown in three places (menu badge, Today tiles, Follow-ups tabs) must come from ONE reader: the badge counted Ready first social messages in SQL while the page listed only stored follow-up rows (105 vs 96). `socialDueRows` in `lib/sql/today.ts` now feeds all three; the test puts the three side by side on one fixture and on `dev` as it stands.
- `social.mark_sent` / `verify` with a `part` only work on a run (type sequence); a whole first message is marked without a part. A row that is a whole message carries `whole: true` and the page sends no part (and hides Skip / Move date, which belong to runs).
- `followups.list` rewrites `follow_ups`: in a test that compares it with the counts, call the list first, or a hand-inserted follow-up row is wiped between the two reads.
- In a SQL UNION, `select distinct on (...) ... order by ...` needs its own parentheses, or the ORDER BY applies to the whole union ("missing FROM-clause entry").

## 4 Dec (P3 run J)
- postgres.js and jsonb: `JSON.stringify(x)` as a column value stores a JSON *string*, and it comes back as a string. Use `q.json(x)` (the fake `q` in `followups-lock.test.mjs` has no `.json`, so `refreshFollowUps` falls back to a string and the reader parses a string row).
- Applying a migration is on the ask-first list: the auto-mode permission check refused `migrate.mjs dev`; do not work around it, ask Lakshmi, then run it.
- A bounce `Transient` event can still carry a 5.1.1 code: the code wins over the type (reason order: code, MailboxFull, Suppressed, Other). The plain reason is worked out on read (`lib/bounce.ts`), not stored.
- A rolled-back test run never leaves the `follow_ups_refresh` marker: time the "nothing changed" list as a second list in the same transaction.
- Native `window.confirm` cannot be screenshotted over CDP: show the confirm's text in the report instead (`confirmText` in `src/lib/inbox.ts`).
- The ~17 s lead panel is not the panel's SQL (2 statements, 1.6 s here): the page fires 5 calls at once and each opens its own database connection (see the run J report).

## 5 Dec (P3 run K)
- **Testing while building:** run only the area's files (`node --test scripts/db/test/<file>`), never the whole suite. The whole suite runs once, at the end, on InstaBox: `node scripts/db/run-suite.mjs --parallel 6 --stats --out ~/kN` (two phases: rolled-back files side by side, then the files that commit rows one by one; log a few hundred KB). Expected time is in the run K report. Do not run dev tests on the Mac while a suite runs on InstaBox (shared `dev`).
- **Where suite time goes:** no single slow test (the slowest is 2%); about 750 tests each wait on many Neon round trips in a row, and files ran one after another. The 612 MB log was stack traces carrying a whole bundle as a `data:` URL from expected network refusals: `scripts/db/test/quiet.mjs` caps every console line and drops those frames.
- Files run side by side can deadlock on the same real rows (rolled-back transactions locking in opposite order): the harness now re-runs a call killed with 40P01 (up to 3 times). Tests that COMMIT rows are listed in `scripts/db/test/groups.json` and run alone, after the others.
- macOS `sed -i` needs an empty suffix and chokes on `\n`: edit with the Edit tool or Python, never `sed -i`.
- Sub-agents built Settings sections (briefs in `p3-reports/runK-briefs/`); they reported the real field names of the server (`name`, `type`, `utm`) over the brief's guesses. Still open every screen before accepting.
- The Agent hook rewrites each call: the first send is refused, re-send the hook's exact text once.

- 5 Dec (P3 run K, Neon limit): tests ran against the live project and used 4.05 of 5 GB in 4 days → tests never run against the live project (guard + DB_PROJECT marker); every run prints its bytes; a read of a whole table in a test is a bug (empty the tables inside the rolled-back transaction or read counts/ids).
- 5 Dec (P3 run K): a helper that deletes rows inside a rolled-back transaction takes row locks and deadlocked with files running beside it → such files run alone in the last phase.

- 5 Dec (P4 runner check): a GitHub token that adds a file under `.github/workflows/` needs the separate **Workflows: Read and write** permission (Contents write gives a 403); dispatching a workflow only needs Actions write. InstaBox keys are per workspace, not per machine; limit them by permission (Machines Write, no Delete).

- 5 Dec (P4): the change number is ONE global sequence, so a test that asserts "unchanged" must run alone (it is in `groups.json` serial); files running beside it bump it with their own (rolled-back) writes. Inside one test transaction `now()` is frozen: use `now() - make_interval(...)` to age a row and compare against `now()` in the same transaction; on this link each query takes ~0.5 s, so a timer-driven write in a test queues behind the test's own queries.
- 5 Dec (P4, Lakshmi): a job must write its heartbeat at least every 3 minutes even inside one long Apify/website call (the runner's own timer does it while a handler runs; never when idle), or another runner takes it over after 10 minutes and the work and Apify credit are doubled.
- 8 Dec (P4): the full suite run one file at a time (`node --test --test-concurrency=1 ...`) took 2 h 1 min and its failure dumps wrote a 600 MB log; the usual side-by-side run is under 15 min. Rule from now on: `npm run test:full` (or `test:area -- files`); `run-suite.mjs` refuses one-at-a-time without `--serial`, prints the expected time and stops at 25 min. If a prompt names a command that conflicts with a documented one, say so and ask first. Once a run has started, let it finish and read it once; do not poll.
- 8 Dec (P4): I ran the whole suite on the Mac against the rule "full suite on InstaBox" (Neon is far from here: `lane-settings` did not finish in 25 min; on the box the whole suite takes about 32 min: settings lane 17.8, files that commit rows about 14). Now `npm run test:full` refuses on the Mac without `--local` and says `npm run test:box`; `test:box` brings the box to the pushed commit and starts the run there. Read the lessons and the documented place before starting a long run.
- 8 Dec (P4): the whole suite was NEVER under 15 min: run K on 4 Dec measured 29 min 52 s (settings lane 17 min 52 s; the lane's 22 files write the same settings rows and wait for each other's row locks), and 8 Dec on the box measured the same lane at 17.8 min. Use the measured time (about 32 min on the box), stop limit 42. A faster suite needs one database per lane or tests that stop writing the shared settings row: a decision for Lakshmi, not a cheap test change.

- 9 Dec (P4 part G): Neon ignores a search path set at connect (direct endpoint too), so a "scratch schema" does not isolate: my first rehearsal ran migrate and import on the real test tables. Isolate with a scratch DATABASE (the string's database name) and prove isolation before running the destructive steps (show `show search_path` or the first query lands where meant). A wall-clock bound in a test measures the link and the other files running beside it: bound what the code controls (statements sent) and keep a wide net for a hang. A "known difference" allow-list path must match the real compare path (`$.body.data.x`, not `$.x`).

- 10 Dec (UAT round 1, Lakshmi): I ran database area tests from the Mac (7 min for one file) after the rule said InstaBox. Rule from now on: any test that touches the database runs on InstaBox (`npm run test:box -- --area <files>`); only screen tests (scripts/ui/test, no database) run on the Mac. Now enforced: `test:area` refuses `scripts/db/` files on the Mac unless `--local` (test `p4-area-guard`).
- UAT fixes (10 Dec): after each fix run only `npm run test:box -- --area <files>`; one full suite only when Lakshmi writes "final run" (a full suite after each fix wastes ~45 min of box time and UAT rows in alcance-test fail the equivalence tests anyway).

- 11 Dec (UAT4 A1): the due-social reader looked at one channel at a time. A rule across channels ("finish one first") needs a test with two channels, and every way of sending (by hand, whole message) must start the follow-ups.
- 11 Dec (UAT4 A6): fixtures had single-part messages only, so "any Ready part" passed for "the first part". Fixtures for sequences have all the parts, in mixed states.
- 11 Dec (UAT4 A2): wording said the filter showed only test leads. Read each filter label as a sentence about what the list will hold.
- 11 Dec (UAT4 A3): server tests posted the token themselves, so a page that dropped it passed. A link flow needs a test of the URL the page calls.
- 11 Dec (UAT4 A4): the Settings offers were never run through the checks. Any saved wording gets a test that the checks accept it.
- 11 Dec (UAT4 A5): the old social checks stayed when the new rules arrived, and the label said "first" without looking. When rules change, search for every checker of the old rules and remove it.
- 11 Dec (UAT4 B3): rows linked to the campaign page; nothing tested where a click lands. Each list row has one tested link target.
- 11 Dec (UAT4 B4): greys passed 4.5:1 and were still hard to read. Small grey text aims for 7:1.
- 11 Dec (UAT4): starting a second `alcance-uat` preview deletes the running one's sign-in key (dev-app removes all temporary keys). Check port 8888 first and reuse the running preview.
- 11 Dec (email 2 offer): readers often see only the newest email, so "hear it answer" did not say what "it" was. Every email names the receptionist before calling it "it". When a saved wording changes, raise RULES_VERSION or old drafts are never checked again.
- 13 Dec: the local preview (`alcance-dev`, `scripts/ui/dev-app.mjs`) runs `netlify dev`; it was started while netlify commands were ruled out. Read what a launch config runs before starting it.
- 13 Dec: a step 6 import broke 7 screen tests that no area run included. After any change under `src/`, run all of `scripts/ui/test/` (no database, safe on the Mac).
- 14 Dec: InstaBox pauses a machine 30 idle minutes after the last API call even with a suite running: hold an activity lease for long runs (test:box now does), and check the machine's settings before blaming a slow test.
- 18 Dec: a repo-wide text search would have read db/local/.env and Lakshmi refused it. Rule: search only the code folders (src, netlify, runner, scripts, db/migrations, docs, tasks), and exclude db/local and every .env* file.
- 18 Dec: `npm run test:box -- --help` started a full run on the box (there is no help flag). Rule: read `scripts/db/box.mjs` for its flags; never pass one it does not list.
