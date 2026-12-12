// outreach.changes: the one tiny read a returning tab makes. A read-only key class; answers {n}; moves only when something really changed.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
let n, ra, ac;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  ra = await import("../../../netlify/functions/lib/sql/runneractions.ts");
  ac = await import("../../../netlify/functions/lib/sql/access.ts");
});
after(() => n?.close());
describe("outreach.changes", () => {
  test("is a read action and answers the change number", () => n.callWrite(async (tx) => {
    assert.equal(ac.actionClass("outreach.changes"), "read");
    assert.ok(ra.RUNNER_ACTIONS.includes("outreach.changes"));
    const a = await ra.runRunnerAction(tx, "outreach.changes", {});
    assert.equal(typeof a.n, "number");
    const b = await ra.runRunnerAction(tx, "outreach.changes", {});
    assert.equal(b.n, a.n, "asking twice does not move it");
    await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
             values ('p4ch-c', 'p4ch-c', 'Made-up', 'plumber', 'Madeupville', 'US', 'America/Chicago', true, 'Made-up', now(), now(), '{}')`;
    const c = await ra.runRunnerAction(tx, "outreach.changes", {});
    assert.ok(c.n > a.n, "a real write moves it");
  }));
});
