// UAT round 4, A5: a social message written by hand is checked with the v3 rules and saved as the lead's next step on that channel
// (every write rolled back; made-up names; a real fetch is refused).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { emptyWorld } from "./empty-world.mjs";

const ROLLBACK = Symbol("rollback");
let c, so, sql, closeDb, realFetch;
async function inTx(fn) {
  try { await sql.begin(async (tx) => { await emptyWorld(tx); await fn(tx); throw ROLLBACK; }); } catch (e) { if (e !== ROLLBACK) throw e; }
}
const newId = () => "u6-" + Math.random().toString(36).slice(2, 11);

before(async () => {
  const { localVar } = await import("../env.mjs");
  process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
  const client = await import("../../../netlify/functions/lib/db/client.ts");
  sql = client.db(); closeDb = client.closeDb;
  await import("../equiv/new-path.mjs");
  c = await import("../../../netlify/functions/lib/sql/campaigns.ts");
  so = await import("../../../netlify/functions/lib/sql/social.ts");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
});
after(() => { globalThis.fetch = realFetch; return closeDb?.(); });

const LAST = "I will leave it here, this is my last message. If someone looks after your phones, who is the right person?"; // 22 words
async function world(tx) {
  const cp = await c.create(tx, { name: "Sample Plumbing Campaign", query: "sample plumbers", structured_query: { location: "Pearland, Texas, USA" } }, { newId, createdBy: null });
  await tx`insert into leads (id, campaign_id, name, email, email_key, category, stop_state, data) values ('u6-a', ${cp.id}, 'Sample u6-a', null, null, 'Plumber', 'none', ${tx.json({})})`;
  return { campaign_id: cp.id, lead_id: "u6-a", channel: "facebook" };
}
const act = (tx, action, p) => so.runSocialAction(tx, action, p, { newId });
const hand = (tx, P) => act(tx, "outreach.social.record_hand", { ...P, text: "Sample message typed by hand" });
const write = (tx, P, text, key = "message") => act(tx, "outreach.social.create", { ...P, parts: { [key]: text } });
const found = (r) => r.review_reasons.join(" | ");
const OLD = /30-minute|must be \d+-\d+|\bwords \(/i;

describe("A5. hand-written social messages", () => {
  test("after a first and a follow-up recorded by hand, the new message is the last one, with no word-count or call-ask finding", () => inTx(async (tx) => {
    const P = await world(tx);
    await hand(tx, P); await hand(tx, P);
    const r = await write(tx, P, LAST);
    assert.deepEqual(r.parts.map((p) => [p.key, p.label, p.text]), [["last", "Last message", LAST]]);
    assert.equal(r.type, "follow_up_channel");
    assert.doesNotMatch(found(r), OLD);
    assert.doesNotMatch(found(r), /call, meeting or demo|\b\d+ words/i);
    assert.deepEqual(r.review_reasons, ["Written by you: not reviewed by the AI."]);
  }));

  test("after a first message only, it is the follow-up, checked as a follow-up", () => inTx(async (tx) => {
    const P = await world(tx);
    await hand(tx, P);
    const r = await write(tx, P, "I messaged you last week about missed calls. Calls still go to voicemail?");
    assert.deepEqual(r.parts.map((p) => [p.key, p.label]), [["follow_up", "Follow-up"]]);
    assert.match(found(r), /offer/i, "the follow-up must carry the saved offer");
  }));

  test("nothing sent yet: a first message, with the v3 checks only", () => inTx(async (tx) => {
    const P = await world(tx);
    const r = await write(tx, P, "Calls often go unanswered while crews are out. How do you handle that today?");
    assert.deepEqual(r.parts.map((p) => [p.key, p.label]), [["message", "Message"]]);
    assert.equal(r.type, "first");
    assert.doesNotMatch(found(r), OLD);
  }));

  test("a message that asks for a call is still flagged, when written and when edited", () => inTx(async (tx) => {
    const P = await world(tx);
    await hand(tx, P); await hand(tx, P);
    const r = await write(tx, P, "This is my last message. Can we book a 30-minute free call with the right person?");
    assert.match(found(r), /A call, meeting or demo ask/);
    const ed = await act(tx, "outreach.social.update", { ...P, parts: { last: LAST } });
    assert.deepEqual(ed.parts.map((p) => [p.key, p.label, p.text]), [["last", "Last message", LAST]]);
    assert.deepEqual(ed.review_reasons, ["Edited by you: not reviewed by the AI."]);
    const again = await act(tx, "outreach.social.update", { ...P, parts: { last: "Shall we schedule a call this week?" } });
    assert.match(found(again), /A call, meeting or demo ask/);
  }));
});
