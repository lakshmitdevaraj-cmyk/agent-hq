// Batch 18 Dec, item 17: "Mark ready" for a social message, on Neon (rolled back). Made-up data.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { CID, seed } from "../equiv/connector-fixture.mjs";

let n, so;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  so = await import("../../../netlify/functions/lib/sql/social.ts");
});
after(() => n?.close());
let seq = 0;
const run = (t, action, p) => so.runSocialAction(t, action, { campaign_id: CID, lead_id: "p2b-a", channel: "facebook", ...p }, { newId: () => `b18m${++seq}` });
const state = async (t) => (await t`select review_status from social_messages where lead_id = 'p2b-a' and channel = 'facebook'`)[0].review_status;
const GOOD = "Hi there, your page shows you cover Madeupville. Who picks up the phone while your crew is on a job?";

describe("item 17: mark a social message ready", () => {
  test("a clean one becomes Ready; editing it takes Ready away", () => n.callWrite(async (t) => {
    await seed(t);
    await run(t, "outreach.social.create", { parts: { message: GOOD } });
    assert.equal(await state(t), "check");
    await run(t, "outreach.social.mark_ready", {});
    assert.equal(await state(t), "ready");
    await run(t, "outreach.social.update", { parts: { message: `${GOOD} Just asking.` } });
    assert.equal(await state(t), "check");
  }));
  test("one that fails a check is refused with the reason and stays as it was", () => n.callWrite(async (t) => {
    await seed(t);
    await run(t, "outreach.social.create", { parts: { message: `${GOOD} Would a short recording of it answering help?` } });
    await assert.rejects(run(t, "outreach.social.mark_ready", {}), /offer/i);
    assert.equal(await state(t), "check");
  }));
});
