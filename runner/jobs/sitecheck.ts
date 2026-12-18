// P4 part C1: the job `site_check_campaign` = "check all websites in a campaign". One job per campaign (payload: campaign_id).
// For each lead with a website it does what the app's per-lead check (enrich_one) does, by calling the same function
// (lib/sql/leadgen.ts checkSite) with the runner's copy of the site code (lib/sitecheckrun.ts), so the result is the same.
// Resumable: a lead already checked since the job first started is left out when another runner takes the job over.
// Prints nothing itself; progress goes to the job row (counts). A lead that fails is counted and skipped, never printed.
import { checkSite } from "../../netlify/functions/lib/sql/leadgen.ts";
import { checkLeadSite, noWebsiteFields, pickBestEmail, type SiteCheckResult, type SiteDeps } from "../../netlify/functions/lib/sitecheckrun.ts";
import type { Q } from "../../netlify/functions/lib/sql/leads.ts";
import type { Handler } from "../run.ts";
import type { MailDomain } from "../../netlify/functions/lib/maildomain.ts";
import { inTx } from "../tx.ts";
import { writeJob } from "../../netlify/functions/lib/sql/campaigns.ts";

type Row = Record<string, unknown>;
export type SiteCheckOpts = SiteDeps & { checkSite?: (lead: Row) => Promise<SiteCheckResult>; mailDomain?: (address: string) => Promise<MailDomain | null> };

const code = (c: string) => Object.assign(new Error(c), { code: c });
export function siteCheckCampaign(o: SiteCheckOpts = {}): Handler {
  return async (ctx) => {
    const campaignId = ctx.payload.campaign_id;
    if (typeof campaignId !== "string" || !campaignId) throw code("bad_payload");
    const startedAt = ctx.job.started_at instanceof Date ? ctx.job.started_at : new Date(String(ctx.job.started_at));
    // The campaign page's button (all_leads): every real lead, as the button did before (no website = no download, only the
    // "No website" note), with the page's banner kept up to date.
    const button = ctx.payload.all_leads === true;
    const rows = await ctx.q`select id, (site_check->>'checked_at')::timestamptz >= ${startedAt} as done from leads
      where campaign_id = ${campaignId} and merged_into is null
        and case when ${button} then not is_test else not excluded and website is not null and btrim(website) <> '' end order by created_at, id`;
    const total = rows.length;
    let done = rows.filter((r) => r.done === true).length, failed = 0;
    const report = async (patch: Row = {}) => {
      if (button) await writeJob(ctx.q, campaignId, "sitecheck", { status: "running", total, done, ...patch });
    };
    await ctx.progress({ done, total, note: "checking_sites" });
    await report();
    const deps = { checkSite: o.checkSite ?? ((lead: Row) => checkLeadSite(lead, { ownerFallback: o.ownerFallback })), noWebsiteFields, pickBestEmail, mailDomain: o.mailDomain } as unknown as Parameters<typeof checkSite>[2];
    for (const r of rows.filter((x) => x.done !== true)) {
      try { await inTx(ctx.q, (tx) => checkSite(tx, { campaign_id: campaignId, lead_id: r.id as string }, deps, false)); } catch { failed++; }
      done++;
      await ctx.progress({ done, total, note: "checking_sites" });
      await report();
      if (done < total) ctx.checkTime();
    }
    const allFailed = total > 0 && failed === total;
    await report({ status: allFailed ? "stopped" : "done", finished_at: new Date().toISOString(), message: allFailed ? "Every website check failed." : "Nothing was drafted or sent." });
    if (allFailed) throw code("all_checks_failed");
  };
}
