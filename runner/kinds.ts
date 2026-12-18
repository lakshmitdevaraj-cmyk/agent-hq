// The job kinds a runner can do. `ping`, which proves a runner can take a job and write progress back
// without reading any lead data (used to prove each runner in part B). Parts C and D add the real kinds here.
import type { Handler } from "./run.ts";
import { mailDomain } from "../netlify/functions/lib/maildomain.ts";
import { siteCheckCampaign } from "./jobs/sitecheck.ts";
import { recheckDrafts } from "./jobs/recheck.ts";
import { browserCheck } from "./jobs/browsercheck.ts";
import { leadImportJob } from "./jobs/leadimport.ts";
import { screenshotCleanup } from "./jobs/cleanup.ts";
import { writeEmailJob, writeReplyJob, writeSocialJob, reviewDraftsJob } from "./jobs/writer.ts";

const ping: Handler = async (ctx) => {
  const steps = typeof ctx.payload.steps === "number" ? Math.min(Math.max(Math.trunc(ctx.payload.steps), 1), 20) : 3;
  for (let i = 1; i <= steps; i++) await ctx.progress({ done: i, total: steps, note: "pinging" });
};

export const handlers: Record<string, Handler> = { ping, site_check_campaign: siteCheckCampaign({ mailDomain }), recheck_drafts: recheckDrafts(), browser_check: browserCheck({ mailDomain }), screenshot_cleanup: screenshotCleanup(), write_email: writeEmailJob(), write_reply: writeReplyJob(), write_social: writeSocialJob(), review_drafts: reviewDraftsJob(), lead_import: leadImportJob() };
