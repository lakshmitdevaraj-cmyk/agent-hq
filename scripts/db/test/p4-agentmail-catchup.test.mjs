// Go-live step 13 (scripts/db/agentmail-catchup.mjs) against a FAKE AgentMail: a local HTTP server on this Mac with made-up messages.
// No database, no real AgentMail. The script is read only: the fake records every request and the test checks they are all GET.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

let srv, base, calls, mod;
const NOW = Date.now(), since = NOW - 3 * 86_400_000;
const at = (d) => new Date(NOW - d * 86_400_000).toISOString();
const MSGS = [
  { message_id: "m-del-new", labels: ["sent", "delivered"], timestamp: at(1) },
  { message_id: "m-del-held", labels: ["sent", "delivered"], timestamp: at(1) },
  { message_id: "m-bounce", labels: ["sent", "bounced"], timestamp: at(2) },
  { message_id: "m-unknown", labels: ["sent", "delivered"], timestamp: at(1) },
  { message_id: "m-pending", labels: ["sent"], timestamp: at(1) },
  { message_id: "m-reply-new", labels: ["received"], timestamp: at(1) },
  { message_id: "m-reply-held", labels: ["received"], timestamp: at(2) },
  { message_id: "m-old", labels: ["sent", "delivered"], timestamp: at(9) },
];
before(async () => {
  mod = await import("../agentmail-catchup.mjs");
  calls = [];
  srv = http.createServer((req, res) => {
    calls.push(req.method);
    const u = new URL(req.url, "http://x");
    res.setHeader("content-type", "application/json");
    if (u.pathname === "/v0/inboxes") return res.end(JSON.stringify({ inboxes: [{ inbox_id: "in-1" }] }));
    if (u.pathname === "/v0/inboxes/in-1/messages") {
      // two pages: the page token decides; newest first
      if (!u.searchParams.get("page_token")) return res.end(JSON.stringify({ messages: MSGS.slice(0, 4), next_page_token: "p2" }));
      return res.end(JSON.stringify({ messages: MSGS.slice(4) }));
    }
    res.statusCode = 404; res.end("{}");
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${srv.address().port}/v0`;
});
after(() => srv?.close());

const get = async (path) => {
  const r = await fetch(`${base}${path}`);
  return r.ok ? { ok: true, body: await r.json() } : { ok: false, status: r.status };
};

test("step 13: reads both pages, drops mail older than the export, only GET requests", async () => {
  const { inboxes, messages } = await mod.readAgentMail(get, since);
  assert.equal(inboxes, 1);
  assert.deepEqual(messages.map((m) => m.message_id).sort(), MSGS.filter((m) => m.message_id !== "m-old").map((m) => m.message_id).sort());
  assert.ok(calls.length >= 3 && calls.every((c) => c === "GET"), "read only");
});

test("step 13: delivered, bounced and replied are compared with the database; unknown ones are listed, never guessed", async () => {
  const { messages } = await mod.readAgentMail(get, since);
  const out = mod.compare(messages, {
    emailsById: new Map([["m-del-new", { id: "e1", status: "sent" }], ["m-del-held", { id: "e2", status: "delivered" }], ["m-bounce", { id: "e3", status: "delivered" }]]),
    haveReplies: new Set(["m-reply-held"]),
  });
  const by = Object.fromEntries(out.rows.map((r) => [r.message_id, r.action]));
  assert.equal(by["m-del-new"], "ADD (status sent -> delivered)");
  assert.equal(by["m-del-held"], "already held");
  assert.equal(by["m-bounce"], "ADD (status delivered -> bounced)", "a bounce after a delivery still applies, as in the webhook");
  assert.match(by["m-unknown"], /^NO MATCH/);
  assert.equal(by["m-reply-new"], "ADD (outreach.replies.sync)");
  assert.equal(by["m-reply-held"], "already held");
  assert.equal("m-pending" in by, false, "sent with no outcome label yet: nothing to add");
  assert.deepEqual([out.tally.delivered, out.tally.bounced, out.tally.replied, out.tally.other], [3, 1, 2, 1]);
  assert.deepEqual([out.to_add, out.unmatched], [3, 1]);
  assert.equal(out.labels_seen.sent, 5, "labels seen are counted so a wrong guess about AgentMail's labels shows at once");
});

test("step 13: a delivered event does not move a replied email backwards", () => {
  const out = new Map([["m1", { id: "e1", status: "replied" }]]);
  const r = mod.compare([{ message_id: "m1", labels: ["sent", "delivered"], timestamp: at(1) }], { emailsById: out, haveReplies: new Set() });
  assert.equal(r.rows[0].action, "out of order, ignore");
  assert.equal(r.to_add, 0);
});

test("step 13: an AgentMail error stops the read with a status, no text", async () => {
  await assert.rejects(() => mod.readAgentMail(async () => ({ ok: false, status: 401 }), since), /inbox list failed \(401\)/);
});
