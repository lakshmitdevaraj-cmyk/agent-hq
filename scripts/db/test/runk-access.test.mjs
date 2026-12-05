// P3 run K: a read-only access key changes nothing. Run H moved `outreach.social.verify` out of the read list (it can save a Blocked
// status); this locks it, and every other social, follow-up and lead action that writes, so a later edit of the read list cannot
// quietly let one through. No database, no network. All names are made up.
import { test } from "node:test";
import assert from "node:assert/strict";

await import("../equiv/ts-ext.mjs"); // lets the lib/sql modules load the app's extensionless imports
const ac = await import("../../../netlify/functions/lib/sql/access.ts");
const social = await import("../../../netlify/functions/lib/sql/social.ts");

const reader = { kind: "agent", agent_id: "a1", sign_in_name: "made-up", scope: "read" };
const drafter = { kind: "agent", agent_id: "a2", sign_in_name: "made-up", scope: "drafts" };
const refused = (key, action, params = {}) => ac.scopeRefusal(key, action, params);

const WRITES = [
  "outreach.social.verify", "outreach.social.create", "outreach.social.update", "outreach.social.mark_sent", "outreach.social.write",
  "outreach.social.delete", "outreach.social.dismiss", "outreach.lead.reply_status", "followups.update", "followups.replied", "followups.linkedin",
  "outreach.leads.add", "outreach.leads.update", "outreach.emails.create", "outreach.emails.update", "outreach.emails.delete",
  "outreach.emails.mark_ready", "outreach.campaign.create", "outreach.campaign.update", "outreach.campaign.archive", "outreach.reply.mark_handled",
  "outreach.lead.touch", "outreach.lead.facts.set", "links.save", "links.remove",
];
const READS = ["outreach.social.list", "outreach.tracker.list", "outreach.tracker.lead", "followups.list", "outreach.inbox.list", "outreach.analytics.overview", "outreach.today", "outreach.menu.counts"];

test("a read-only key is refused every action that writes, with the code 'scope' and a plain reason", () => {
  for (const a of WRITES) {
    const no = refused(reader, a);
    assert.equal(no?.code, "scope", `${a} must be refused for a read-only key`);
    assert.equal(no?.status, 403);
    assert.match(no.message, /read only/);
  }
});

test("a read-only key may still look (the screens' reads)", () => {
  for (const a of READS) assert.equal(refused(reader, a), null, `${a} is a read`);
});

test("outreach.social.verify needs a key that can write drafts: drafts passes, read does not", () => {
  assert.equal(ac.actionClass("outreach.social.verify"), "drafts");
  assert.equal(refused(drafter, "outreach.social.verify"), null);
  assert.equal(refused(reader, "outreach.social.verify")?.code, "scope");
});

test("every social action the SQL module serves is either a read on the list above or refused for a read-only key", () => {
  const reads = new Set(["outreach.social.list", "outreach.social.plan", "outreach.social.batch.status", "outreach.lead.touches"]);
  for (const a of social.SOCIAL_ACTIONS) {
    if (reads.has(a)) assert.equal(refused(reader, a), null, `${a} only looks`);
    else assert.equal(refused(reader, a)?.code, "scope", `${a} changes something, so a read-only key is refused`);
  }
});
