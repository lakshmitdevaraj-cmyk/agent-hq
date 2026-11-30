// P3 run G: two overlapping follow-up refreshes (the menu badge and a screen) both inserted the same rows and one
// failed with a duplicate key. Each rewrite must take a transaction lock before it deletes. A fake `q` records the
// statements: no database, nothing written.
import test from "node:test";
import assert from "node:assert/strict";
import "../../db/equiv/ts-ext.mjs";

const { refreshFollowUps } = await import("../../../netlify/functions/lib/sql/followups.ts");

function recorder() {
  const statements = [];
  const q = (first) => {
    if (!first?.raw) return first; // q(rows): the insert helper
    statements.push(first.join("?").trim().replace(/\s+/g, " "));
    return Promise.resolve([]);
  };
  return { q, statements };
}
const row = { lead_id: "made-up-lead", channel: "email", campaign_id: "made-up-campaign", step_key: "2", position: 2, due_date: "2026-12-01" };

for (const [name, leadIds] of [["the whole list", undefined], ["one lead", ["made-up-lead"]]]) {
  test(`rewriting ${name} takes the lock before it deletes or inserts`, async () => {
    const { q, statements } = recorder();
    await refreshFollowUps(q, leadIds, new Date("2026-11-30T00:00:00Z"), [row]);
    assert.match(statements[0], /pg_advisory_xact_lock/);
    assert.match(statements[1], /^delete from follow_ups/);
    assert.match(statements[2], /^insert into follow_ups/);
  });
}
