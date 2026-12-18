// P4 part C3 (F42): the job `browser_check` (payload: campaign_id, optional lead_id to force one lead).
// One Apify browser run opens each eligible lead's pages in a real browser; the same detectors read the rendered pages, and the
// homepage picture (at most 60 KB) goes into lead_screenshots, never into the lead record. A lead without a picture gets the reason.
// Same eligibility and cap as the app's plan (leads the plain check marked "needs browser", the campaign's browser check limit).
// Resumable: a lead whose picture/reason was saved since the job first started is left out. Prints nothing itself; counts go to the job row.
import { browserInput, pagesByLead, screenshotErrorsByLead, screenshotsByLead } from "../../netlify/functions/lib/browsercheck.ts";
import { analyzeSite, pickBestEmail, siteBase } from "../../netlify/functions/lib/sitecheckrun.ts";
import { campaignSkipCtx } from "../../netlify/functions/lib/sql/leadrules.ts";
import { isJunkEmail, leadSkipReason } from "../../netlify/functions/lib/outreach.ts";
import { writeSiteFields } from "../../netlify/functions/lib/sql/leadgen.ts";
import { campaignCtxRecord, leadRecord } from "../../netlify/functions/lib/sql/leads.ts";
import { saveNoScreenshot, saveScreenshot, type WhyCode } from "../../netlify/functions/lib/sql/screenshots.ts";
import type { Handler } from "../run.ts";
import type { MailDomain } from "../../netlify/functions/lib/maildomain.ts";
import { countUsage } from "../../netlify/functions/lib/usage.ts";
import { realApify, type Apify, type Row } from "../apify.ts";
import { inTx } from "../tx.ts";

const code = (c: string) => Object.assign(new Error(c), { code: c });
const DEFAULT_CAP = 25;
const MAX_WAIT_MS = 60 * 60_000; // far below InstaBox's 120 minutes
const BLOCKED = /access denied|just a moment|captcha|cloudflare|forbidden|are you a robot|verify you are human/i;
const isBlocked = (html: string) => html.length < 8000 && BLOCKED.test(html);
const unique = <T>(a: T[]) => [...new Set(a)];

export type BrowserCheckOpts = { apify?: Apify; pollMs?: number; mailDomain?: (address: string) => Promise<MailDomain | null> };
export function browserCheck(o: BrowserCheckOpts = {}): Handler {
  return async (ctx) => {
    const campaignId = ctx.payload.campaign_id;
    const forced = typeof ctx.payload.lead_id === "string" ? ctx.payload.lead_id : null;
    if (typeof campaignId !== "string" || !campaignId) throw code("bad_payload");
    const startedAt = ctx.job.started_at instanceof Date ? ctx.job.started_at : new Date(String(ctx.job.started_at));
    const [checkedRow] = await ctx.q`select data->'browser_checked_ids' as ids from campaign_jobs where campaign_id = ${campaignId} and kind = 'browser_check'`;
    const [settings] = await ctx.q`select data from outreach_settings where key = 'settings'`;
    const checked = new Set<string>(Array.isArray(checkedRow?.ids) ? (checkedRow!.ids as string[]) : []);
    const capSetting = (settings?.data as Row | undefined)?.browser_check_cap;
    const cap = Math.max(1, Math.min(200, typeof capSetting === "number" ? capSetting : DEFAULT_CAP));
    const rows = await ctx.q`select l.*, (s.saved_at >= ${startedAt}) as shot_done from leads l left join lead_screenshots s on s.campaign_id = l.campaign_id and s.lead_id = l.id
      where l.campaign_id = ${campaignId} and l.merged_into is null and l.website is not null and btrim(l.website) <> ''
        and ${forced ? ctx.q`l.id = ${forced}` : ctx.q`(not l.excluded and not l.is_test and l.stop_state not in ('do_not_contact') and l.site_check->>'needs_browser' = 'true' and coalesce(l.site_check->>'via', '') <> 'browser' and l.site_check->>'browser_attempted_at' is null)`}
      order by (case when l.email is not null and btrim(l.email) <> '' then 0 else 1 end), l.created_at, l.id`;
    // New leads count against the cap; one already browser-checked in this campaign can be re-checked for free.
    let room = Math.max(0, cap - checked.size);
    const picked = (forced ? rows : rows.filter((r) => { if (checked.has(r.id as string)) return true; if (room <= 0) return false; room--; return true; }));
    const total = picked.length;
    const todo = picked.filter((r) => r.shot_done !== true);
    let done = total - todo.length;
    await ctx.progress({ done, total, note: "browser_check" });
    if (todo.length === 0) return;
    const sites = todo.map((r) => ({ lead_id: r.id as string, base: siteBase(String(r.website))?.toString() ?? "" })).filter((x) => x.base);
    const noSite = todo.filter((r) => !sites.some((s) => s.lead_id === r.id));
    for (const r of noSite) { await saveNoScreenshot(ctx.q, campaignId, r.id as string, "no_website"); done++; }
    if (sites.length === 0) { await ctx.progress({ done, total, note: "browser_check" }); return; }

    const apify = o.apify ?? realApify(process.env, fetch, { onStart: () => { void countUsage(ctx.q, "apify", { source: "runner" }); } });
    // The run's id is kept on the job: a run taken over (or put back before a time limit) reads it instead of paying again.
    let runId = typeof ctx.state.apify_run_id === "string" ? ctx.state.apify_run_id : "";
    if (!runId) {
      ({ runId } = await apify.start(browserInput(sites)));
      await ctx.saveState({ apify_run_id: runId });
    }
    const t0 = Date.now();
    let status = "RUNNING", datasetId: string | null = null;
    while (Date.now() - t0 < MAX_WAIT_MS) {
      ctx.checkTime();
      await new Promise((r) => setTimeout(r, o.pollMs ?? 7000));
      const st = await apify.status(runId);
      status = st.status; datasetId = st.datasetId ?? datasetId;
      if (["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"].includes(status)) break;
    }
    if (status === "RUNNING") throw code("apify_timeout");
    if (status !== "SUCCEEDED" && !datasetId) throw code("apify_run_failed");
    if (status === "FAILED" || status === "ABORTED") throw code("apify_run_failed");
    const items = datasetId ? await apify.items(datasetId) : [];
    const pages = pagesByLead(items), shots = screenshotsByLead(items), shotErrors = screenshotErrorsByLead(items);
    const nowIso = new Date().toISOString();
    const skipCtx = campaignSkipCtx(await campaignCtxRecord(ctx.q, campaignId));
    const newlyChecked: string[] = [];
    for (const r of todo.filter((x) => sites.some((s) => s.lead_id === x.id))) {
      const id = r.id as string;
      const lp = pages.get(id);
      await inTx(ctx.q, async (tx) => {
        if (!lp || lp.length === 0) {
          await saveNoScreenshot(tx, campaignId, id, "site_did_not_load");
          await tx`update leads set site_check = coalesce(site_check, '{}'::jsonb) || ${tx.json({ needs_browser: true, needs_browser_reason: "The browser check could not open this site", browser_error: "no pages loaded", browser_attempted_at: nowIso })} where id = ${id}`;
          return;
        }
        const home = lp[0];
        const blocked = isBlocked(home.html) || (!shots.get(id) && BLOCKED.test(home.html) && home.html.length < 20000);
        const res = await analyzeSite(leadRecord(r), lp, "browser");
        // Item 13: an email seen only on the rendered page is saved, by the plain check's own rules (never over a saved or hand-cleared one).
        const junk = r.email && isJunkEmail(r.email as string) ? (r.email as string) : null;
        const skip = leadSkipReason(leadRecord(r) as Parameters<typeof leadSkipReason>[0], skipCtx)?.code;
        const keep = (!!r.email && !junk) || r.email_source === "manual" || skip === "gov_edu_email" || skip === "chain" || skip === "out_of_state";
        const email = keep || blocked ? null : pickBestEmail(res.emails);
        const address = email ?? (keep && !junk ? (r.email as string | null) : null);
        const domain = address && o.mailDomain ? await o.mailDomain(address) : null;
        const fields = domain ? { ...res.fields, site_check: { ...(res.fields.site_check as Row), mail_domain: domain } } : res.fields;
        await writeSiteFields(tx, id, { ...fields, browser_checked_at: nowIso, ...(email ? { enriched_at: nowIso, enrichment_source: "website_scrape" } : {}) }, { junk: keep ? null : junk, email });
        newlyChecked.push(id);
        const shot = shots.get(id);
        if (shot && !blocked) await saveScreenshot(tx, campaignId, id, shot);
        else {
          const why: WhyCode = blocked ? "blocked" : /block|denied|captcha|forbidden/i.test(shotErrors.get(id) ?? "") ? "blocked" : "shot_failed";
          await saveNoScreenshot(tx, campaignId, id, why);
        }
      });
      done++;
      await ctx.progress({ done, total, note: "browser_check" });
    }
    if (newlyChecked.length) {
      const ids = unique([...checked, ...newlyChecked]);
      await ctx.q`insert into campaign_jobs (campaign_id, kind, data) values (${campaignId}, 'browser_check', ${ctx.q.json({ browser_checked_ids: ids })})
                  on conflict (campaign_id, kind) do update set data = campaign_jobs.data || excluded.data`;
    }
  };
}
