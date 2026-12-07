// P4 part C3: the job `screenshot_cleanup` = the daily screenshot cleanup (rules in lib/sql/screenshots.ts). It prints counts only.
import { cleanupScreenshots } from "../../netlify/functions/lib/sql/screenshots.ts";
import type { Handler } from "../run.ts";

export function screenshotCleanup(): Handler {
  return async (ctx) => {
    const removed = await cleanupScreenshots(ctx.q);
    await ctx.progress({ done: removed, total: removed, note: "screenshots_removed" });
  };
}
