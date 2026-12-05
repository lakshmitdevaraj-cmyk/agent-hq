# P3 plan: the screens (branch `rebuild/p3-screens`, from `rebuild/p2b-connector` at `df32652`)

Prompt, scope, look reference, run reports and screenshots are outside the repo: `~/Documents/ShiftForge HQ/p3-reports/`. Runs G to K, one per session. Every run ends with a report; the next waits for Lakshmi's go.

Written in run G from a static read of the screens and of the SQL path (nothing run for the inventory). Re-check an action before building on it.

Pages are in `src/pages/`, SQL in `netlify/functions/lib/sql/`. "Missing" = no action or an incomplete one on the SQL path; new ones go on the SQL path only, with tests, and no line is removed from `command.ts`.

## Run G: foundation (done)

| ID | Files | Actions |
|---|---|---|
| N1–N7 menu | `lib/nav.ts`, `components/Sidebar.tsx`, `App.tsx`, `pages/SettingsLayout.tsx`, `pages/Today.tsx` | `followups.list` (menu badge) |
| S0 global search box | `components/GlobalSearch.tsx`, `pages/Prospects.tsx` (`?lead=`) | `outreach.search` |
| L2 font and sizes, L4 widths | `index.html`, `app.css`, `tailwind.config.js` | |
| L3 shared set | `components/ui/`, `lib/ui.ts` | |
| D2 name | `index.html`, `public/favicon.svg` | |
| First-run key race | `lib/api.ts`, `components/SignInGate.tsx` | `auth.bootstrap`, `config.status` |
| X1–X7 out of the menu and routes | `App.tsx` | |

## Run H: Today, Outreach, campaign page

| ID | Files | Actions that exist | Missing |
|---|---|---|---|
| S1 Today | `pages/Today.tsx` | `outreach.replies.list`, `followups.list`, `outreach.send.plan`, `outreach.send.today`, `webhook.list`, `outreach.job.resume_due` | The C1 `today` / `planSend` / `health` functions (`lib/alcance/client.ts`) are not actions in `command.ts`. The plan lists only the ready group (no "not marked ready" / "blocked" with reasons, no business name). No cross-campaign list of unsent social first drafts. No stuck-job list. |
| Approve button (P2b) | `pages/Today.tsx` | `/approve/<id>` page (unchanged) | List of pending approvals (`approvals` table, `status = 'pending'`, not expired). |
| S2 Outreach list | `pages/Outreach.tsx` | `outreach.campaign.list` (`q`, `filter`, `sort`) | **Archived**: no marker or filter; needs the R10 decision first (see "Needs Lakshmi"). |
| S3 Campaign page | `pages/CampaignDetail.tsx`, `components/SocialMessages.tsx` | `outreach.campaign.get`, `outreach.leads.list`, `outreach.emails.*`, `outreach.social.list` | Per-campaign Activity (`activity.list` has no campaign filter). Search in the tabs can be done on the loaded campaign. |
| A4 Write email / message | `CampaignDetail.tsx`, `Prospects.tsx` | `outreach.emails.create`, `outreach.social.update` | A message with no draft yet (no social create; `social.write` is 501 until P4). |
| A5 social blocks | `components/SocialMessages.tsx` | `outreach.social.*`, `outreach.lead.touches`, `outreach.lead.fb_checked` | |

## Run I: Prospects, Follow-ups, search

| ID | Files | Actions that exist | Missing |
|---|---|---|---|
| S4 Prospects | `pages/Prospects.tsx`, `lib/prospects.ts` | `outreach.prospects.list` (`q`, `campaign_id`, cursor) | Page number and total, filters, sort, all matching ids. |
| F23–F27 chips | same | row fields | F24 "emails still running" field and the warning; F26 must show the next unsent email's status (today: newest draft). |
| A1 Add lead | new component | `outreach.leads.add` (single, paste, CSV; duplicate check) | Preview without writing; column mapping. |
| Lead panel | `Prospects.tsx` | `outreach.leads.update`, `outreach.lead.*`, `outreach.social.*` | A one-lead read (for `?lead=` once the list is paged). |
| S5 Follow-ups | `pages/FollowUps.tsx` | `followups.list` (F10 already applied), `followups.update` / `replied` / `linkedin` | Server search. `followups.list` rewrites `follow_ups` on every read: consider read-only. |
| S0 search | those lists | `outreach.search` | Owner name in results; phone matching on digits only. |

## Run J: Inbox, Sent, Analytics

| ID | Files | Actions that exist | Missing |
|---|---|---|---|
| S6 Replies | `pages/Inbox.tsx` | `outreach.replies.list` / `get`, `outreach.reply.send`, `links.list` / `build`, `form.link` | Mark handled; unhandled first; search. `outreach.reply.draft` is 501 until P4. |
| S6b Sent | new page part | none | Sent list (emails and recorded social, filters, search, 50 a page); whole conversation for a lead. |
| S7 Analytics | `pages/Analytics.tsx` | `outreach.analytics.summary` (totals, campaigns) | By step, channel, niche, area, week; opt-outs; positive replies (no field exists); reply links are not click-tracked (`reply.send` does not wrap links). |

## Run K: Settings and removals

| ID | Files | Actions that exist | Missing |
|---|---|---|---|
| V1 Sending | `pages/Settings.tsx` | `outreach.settings.get` / `set`, `outreach.inboxes.list` | Blackout dates. |
| V2 Footer | same | settings `postal_address`, `outreach.footer.preview` | A preview with no existing email. |
| V3 Country profiles | same | none | Read and edit `country_profiles`. |
| V4 Writing, Links | same | settings, `links.*` | |
| V5 Forms | `pages/Forms.tsx`, `FormSubmissions.tsx` | `form.*` | Search and paging of submissions. The Forms page still calls `page.list` (410). |
| V6, V7 AI and keys | `Settings.tsx` | settings models, `config.*` | |
| V8 Connections | new section, `components/WebhookSetupCard.tsx` | `webhook.*`, `outreach.webhook.*`, `connector.sessions.list` / `revoke`, `agent.register` / `list` / `revoke` / `set_scope` | CRM card is static. |
| V9 History | `pages/Activity.tsx` | `activity.list` | Search. The page shows demo entries when the log is empty: remove. |
| V10 Appearance | `components/ThemeSwitch.tsx` | | |
| X4–X9 | files listed in the run report | | Ask before deleting. |

## Needs Lakshmi (before the run that uses it)

1. **R10 "Archived" campaign** (run H): the orphan leads and emails are still undecided (`db/README.md`).
2. **"Positive replies"** (run J): what counts, since nothing stores it.
3. **Read-only access keys** (checked in run K, `runk-access.test.mjs`): `outreach.social.verify` was moved to drafts in run H, so a read-only key is refused (403 scope); the test locks it and every social, follow-up and lead write. (`outreach.webhook.events` with `apply` now needs the master key: fixed 30 Nov.)
4. **AI writing** (`reply.draft`, `social.write`, generate): 501 until P4, so those buttons cannot work in P3.

## How each run is checked

- Tests: `node --test scripts/ui/test/*.test.mjs` while building; the full suite once on InstaBox (`scripts/db/test/*.test.mjs scripts/ui/test/*.test.mjs`); `npx tsc -b`; `npx vite build`.
- Screens: start `alcance-dev` (`.claude/launch.json`, not committed; it runs `scripts/ui/dev-app.mjs` with `ALCANCE_KEY_FILE` set to a temporary file), then `node scripts/ui/shots.mjs <folder outside the repo> <key file> name=/path`. Outbound calls are blocked.
