// Batch 18 Dec, items 3-8 and 26: the connector's new safe changes, on Neon (every change rolled back). Made-up data, no network.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { CID, ctxFor, masterKey, seed, signIn, tool } from "../equiv/connector-fixture.mjs";

let n, mod, realFetch;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
  delete process.env.ALCANCE_PUBLIC_URL;
  mod = await import("../../../netlify/functions/lib/connector/http.ts");
});
after(() => { globalThis.fetch = realFetch; return n?.close(); });
const withConn = (fn) => n.callWrite(async (t) => {
  await seed(t);
  const ctx = ctxFor(t);
  const s = await signIn(mod, ctx, await masterKey(t));
  return fn(t, (name, args) => tool(mod, ctx, s.access, name, args));
});
const lead = (t, id) => t`select * from leads where id = ${id}`.then((r) => r[0]);
const social = (t, id) => t`select step_key, body, status, review_status from social_messages where lead_id = ${id} order by step, step_key`;
const GOOD = "Hi there, your page shows you cover Madeupville. Who picks up the phone while your crew is on a job?";

describe("items 3, 4, 8 and 26: lead changes", () => {
  test("set_lead_email: a bad address is refused; unsent drafts move to the new one", () => withConn(async (t, call) => {
    assert.equal((await call("set_lead_email", { lead_id: "p2b-a", email: "not-an-address" })).isError, true);
    const r = await call("set_lead_email", { lead_id: "p2b-a", email: "new@p2b-a.test" });
    assert.equal(r.isError, false, JSON.stringify(r.data));
    assert.equal(r.data.drafts_updated, 1);
    assert.equal((await t`select to_email from emails where id = 'p2b-a-e1'`)[0].to_email, "new@p2b-a.test");
  }));
  test("save_lead_link: each channel; a wrong link is refused; no other field can be sent", () => withConn(async (t, call) => {
    for (const [channel, url] of [["facebook", "https://www.facebook.com/madeupplumbing"], ["instagram", "https://www.instagram.com/madeupplumbing"], ["linkedin", "https://www.linkedin.com/company/madeupplumbing"]]) {
      assert.equal((await call("save_lead_link", { lead_id: "p2b-a", channel, url })).isError, false, channel);
    }
    assert.equal((await t`select count(*)::int as n from lead_social_links where lead_id = 'p2b-a' and source = 'manual'`)[0].n, 3);
    assert.equal((await call("save_lead_link", { lead_id: "p2b-a", channel: "facebook", url: "https://example.test/x" })).isError, true);
    assert.equal((await call("save_lead_link", { lead_id: "p2b-a", channel: "facebook", url: "https://www.facebook.com/x", excluded: true })).data.code, "bad_arguments");
  }));
  test("stop_lead: the channel is saved; a wrong one is refused; without one, as before", () => withConn(async (t, call) => {
    assert.equal((await call("stop_lead", { lead_id: "p2b-a", reason: "Said no", channel: "Pigeon" })).isError, true);
    assert.equal((await lead(t, "p2b-a")).do_not_contact, false);
    assert.equal((await call("stop_lead", { lead_id: "p2b-a", reason: "Said no", channel: "Phone" })).isError, false);
    assert.equal((await lead(t, "p2b-a")).data.stop_channel, "phone");
    await call("stop_lead", { lead_id: "p2b-b", reason: "Said no" });
    assert.equal((await lead(t, "p2b-b")).data.stop_channel, undefined);
  }));
  test("add_lead_fact: saved with its page; a page is required", () => withConn(async (t, call) => {
    assert.equal((await call("add_lead_fact", { lead_id: "p2b-a", fact: "Family run since 1987", source_url: "nope" })).isError, true);
    const r = await call("add_lead_fact", { lead_id: "p2b-a", fact: "Family run since 1987", source_url: "https://made-up.test/about" });
    assert.equal(r.isError, false, JSON.stringify(r.data));
    assert.equal((await t`select fact, source from lead_facts where lead_id = 'p2b-a'`)[0].fact, "Family run since 1987 (from https://made-up.test/about)");
  }));
});

describe("items 5, 6 and 7: social drafts", () => {
  const save = (call, message, id = "p2b-a") => call("save_social_draft", { campaign_id: CID, lead_id: id, channel: "facebook", parts: { message } });
  test("a first message with the offer is refused with the reason and nothing is saved", () => withConn(async (t, call) => {
    const r = await save(call, `${GOOD} Would a short recording of it answering help?`);
    assert.equal(r.isError, true);
    assert.equal(r.data.code, "blocked_by_checks");
    assert.match(r.data.error, /offer/i);
    assert.equal((await social(t, "p2b-a")).length, 0);
    assert.equal((await save(call, GOOD)).isError, false);
  }));
  test("edit: an unsent message changes and is never Ready; a bad edit and a sent message are refused", () => withConn(async (t, call) => {
    await save(call, GOOD);
    const ok = await call("edit_social_draft", { lead_id: "p2b-a", channel: "facebook", parts: { message: `${GOOD} ` + "Just wondering." } });
    assert.equal(ok.isError, false, JSON.stringify(ok.data));
    let [row] = await social(t, "p2b-a");
    assert.equal(row.review_status, "check");
    // A real hard failure (an offer in a first message): refused with the reason, and the saved text stays.
    const bad = await call("edit_social_draft", { lead_id: "p2b-a", channel: "facebook", parts: { message: `${GOOD} Would a short recording of it answering help?` } });
    assert.equal(bad.isError, true);
    assert.equal(bad.data.code, "blocked_by_checks");
    assert.match((await social(t, "p2b-a"))[0].body, /Just wondering/);
    await t`update social_messages set status = 'sent', sent_at = now() where lead_id = 'p2b-a'`;
    const no = await call("edit_social_draft", { lead_id: "p2b-a", channel: "facebook", parts: { message: GOOD } });
    assert.equal(no.isError, true);
    assert.equal(no.data.code, "already_sent");
    [row] = await social(t, "p2b-a");
    assert.match(row.body, /Just wondering/);
    // The app's own action is guarded too.
    const s = await import("../../../netlify/functions/lib/sql/social.ts");
    await assert.rejects(s.runSocialAction(t, "outreach.social.update", { campaign_id: CID, lead_id: "p2b-a", channel: "facebook", parts: { message: "changed" } }, { newId: () => "b18x" }), /sent/i);
  }));
  test("delete: counts what was removed; a second call and a sent message are refused", () => withConn(async (t, call) => {
    await save(call, GOOD);
    assert.equal((await call("delete_social_draft", { lead_id: "p2b-a", channel: "facebook" })).data.removed, 1);
    assert.equal((await call("delete_social_draft", { lead_id: "p2b-a", channel: "facebook" })).data.code, "nothing_to_delete");
    await save(call, GOOD, "p2b-b");
    await t`update social_messages set status = 'sent', sent_at = now() where lead_id = 'p2b-b'`;
    assert.equal((await call("delete_social_draft", { lead_id: "p2b-b", channel: "facebook" })).data.code, "already_sent");
    assert.equal((await social(t, "p2b-b")).length, 1);
  }));
});
