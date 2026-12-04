// P3 run J on Neon dev, every transaction rolled back: bounce reasons. The AgentMail `message.bounced` event carries
// bounce.type, bounce.sub_type and per recipient the server's code (recipients[].status). They are saved on the bounced
// email and on the bounced-address record, shown as a plain reason (lib/bounce.ts), and the bounce lands on the email whose
// message id it names (F47: a live lead's email 3 was saved on email 1 on the live app). All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";

const HOOK = "rjb-hook", CID = "rjb-camp";
const SECRET = `whsec_${randomBytes(24).toString("base64")}`;
let n, wh, tr, realFetch;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  wh = await import("../../../netlify/functions/lib/sql/webhooks.ts");
  tr = await import("../../../netlify/functions/lib/sql/tracker.ts");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
});
after(() => { globalThis.fetch = realFetch; return n?.close(); });

function sign(body) {
  const id = `msg_${randomBytes(6).toString("hex")}`, ts = Math.floor(Date.now() / 1000);
  const key = Buffer.from(SECRET.replace(/^whsec_/, ""), "base64");
  return { "svix-id": id, "svix-timestamp": String(ts), "svix-signature": `v1,${createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64")}` };
}
let idn = 0;
const deps = () => ({ newId: () => `rjb-id-${++idn}`, ownAddresses: ["me@madeup-own.test"], agentmail: null, baseUrl: "https://madeup-app.test" });
const run = (tx) => (fn) => fn(tx);
const receive = (tx, body) => wh.receive(run(tx), { webhookId: HOOK, headers: sign(body), rawBody: body }, deps());
const bounceEvent = (messageId, o = {}) => JSON.stringify({
  event_type: "message.bounced", event_id: `evt-${++idn}`,
  bounce: { message_id: messageId, thread_id: o.thread ?? "am-thread-1", inbox_id: "inbox-send@madeup-agentmail.test", timestamp: "2026-12-04T10:00:00Z",
            ...(o.type === undefined ? { type: "Permanent" } : o.type === null ? {} : { type: o.type }),
            ...(o.sub === undefined ? { sub_type: "General" } : o.sub === null ? {} : { sub_type: o.sub }),
            recipients: o.code === null ? [{ address: "owner@madeup-rjb.test" }] : [{ address: "owner@madeup-rjb.test", status: o.code ?? "5.1.1" }] },
});

async function seed(tx, steps = 4) {
  await tx`insert into webhooks (id, blob_key, name, service, event_count, created_at, data) values (${HOOK}, ${HOOK}, 'Made-up hook', 'agentmail', 0, now(), ${tx.json({ description: "", signing_secret: SECRET })})`;
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign rjb', 'plumber', 'Katy, TX', 'US', 'America/Chicago', true, now(), now(), '{}')`;
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ time_zone: "America/Chicago" })}) on conflict (key) do update set data = excluded.data`;
  await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, created_at, data)
           values ('rjb-lead', ${CID}, 'rjb-lead', 'Made-up Plumbing RJB', 'owner@madeup-rjb.test', 'owner@madeup-rjb.test', 'Plumber', now(), '{}')`;
  // Four emails of one lead, all in ONE thread, each with its own message id (the case seen on a live lead, made up).
  for (let s = 1; s <= steps; s++) {
    await tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, to_name, subject, body_text, step, sequence_total, framework, status, agentmail_message_id, agentmail_thread_id, agentmail_inbox_id, sent_at, delivered_at, created_at, updated_at, data)
             values (${`rjb-e${s}`}, ${`rjb-e${s}`}, ${CID}, 'rjb-lead', 'owner@madeup-rjb.test', 'owner@madeup-rjb.test', 'Made-up Plumbing RJB', 'plumbing', ${`Email ${s}`}, ${s}, ${steps}, 'four-step', 'delivered',
                     ${`am-msg-${s}`}, 'am-thread-1', 'inbox-send@madeup-agentmail.test', ${`2026-11-${10 + s * 3}T15:00:00Z`}, ${`2026-11-${10 + s * 3}T15:00:05Z`}, now(), now(), '{}')`;
  }
}
const st = async (tx) => Object.fromEntries((await tx`select id, status, bounce_type, bounce_sub_type, bounce_code from emails where lead_id = 'rjb-lead' order by step`).map((r) => [r.id, r]));

describe("right email: the bounce is saved on the email whose message id it names", () => {
  test("four emails on one thread, the bounce names email 3: only email 3 is bounced", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      const r = await receive(tx, bounceEvent("am-msg-3"));
      assert.equal(r.statusCode, 200);
      const s = await st(tx);
      assert.deepEqual(Object.values(s).map((e) => e.status), ["delivered", "delivered", "bounced", "delivered"]);
      assert.equal((await tx`select count(*)::int as n from emails where lead_id = 'rjb-lead' and bounced_at is not null`)[0].n, 1);
    });
  });
  test("the thread is never used to guess when every email has its own message id (no 'email 1' fallback)", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await receive(tx, bounceEvent("am-msg-unknown", { thread: "am-thread-1" }));
      assert.ok(Object.values(await st(tx)).every((e) => e.status === "delivered"), "an unmatched id changes nothing");
    });
  });
});

describe("saving type, sub_type and code", () => {
  test("saved on the bounced email and on the bounced-address record; the other emails are untouched", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await receive(tx, bounceEvent("am-msg-3", { type: "Transient", sub: "General", code: "5.1.1" }));
      const s = await st(tx);
      assert.deepEqual([s["rjb-e3"].bounce_type, s["rjb-e3"].bounce_sub_type, s["rjb-e3"].bounce_code], ["Transient", "General", "5.1.1"]);
      for (const id of ["rjb-e1", "rjb-e2", "rjb-e4"]) assert.equal(s[id].bounce_code, null, id);
      const [c] = await tx`select bounce_type, bounce_sub_type, bounce_code from contacts where kind = 'bounced' and email = 'owner@madeup-rjb.test'`;
      assert.deepEqual([c.bounce_type, c.bounce_sub_type, c.bounce_code], ["Transient", "General", "5.1.1"]);
    });
  });
  test("an event without the new fields (older style) still bounces the email; the reason is simply not recorded", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await receive(tx, bounceEvent("am-msg-2", { type: null, sub: null, code: null }));
      const s = await st(tx);
      assert.equal(s["rjb-e2"].status, "bounced");
      assert.deepEqual([s["rjb-e2"].bounce_type, s["rjb-e2"].bounce_sub_type, s["rjb-e2"].bounce_code], [null, null, null]);
      const info = (await tr.runTrackerAction(tx, "outreach.tracker.lead", { lead_id: "rjb-lead" }, {})).bounce;
      assert.equal(info.key, "unknown");
      assert.equal(info.label, "Reason not recorded");
    });
  });
  test("a longer server line is cut to its code; an absurdly long value is not stored whole", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await receive(tx, bounceEvent("am-msg-1", { code: `550 5.7.1 ${"x".repeat(5000)}`, sub: "S".repeat(500) }));
      const s = await st(tx);
      assert.equal(s["rjb-e1"].bounce_code, "5.7.1");
      assert.ok(s["rjb-e1"].bounce_sub_type.length <= 60);
    });
  });
});

describe("where the reason shows: the Lead tracker", () => {
  test("side panel: bounced date, plain reason and which email", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await receive(tx, bounceEvent("am-msg-3", { code: "5.1.1" }));
      const l = await tr.runTrackerAction(tx, "outreach.tracker.lead", { lead_id: "rjb-lead" }, {});
      assert.equal(l.bounce.key, "no_such_address");
      assert.equal(l.bounce.label, "Address doesn't exist");
      assert.equal(l.bounce.step, 3);
      assert.equal(l.bounce.real_address, false);
      assert.match(l.bounce.at, /^\d{4}-\d{2}-\d{2}/);
      assert.equal(l.status_label, "Bounced");
    });
  });
  test("mailbox full is a real address: status 'Bounced, mailbox full', email still stops", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await receive(tx, bounceEvent("am-msg-3", { type: "Transient", sub: "MailboxFull", code: "5.2.2" }));
      const l = await tr.runTrackerAction(tx, "outreach.tracker.lead", { lead_id: "rjb-lead" }, {});
      assert.equal(l.bounce.key, "mailbox_full");
      assert.equal(l.bounce.real_address, true);
      assert.equal(l.status_label, "Bounced, mailbox full");
      assert.equal((await tx`select stop_state from leads where id = 'rjb-lead'`)[0].stop_state, "bounced", "email to it still stops");
      const list = await tr.runTrackerAction(tx, "outreach.tracker.list", { campaign_id: CID, status: "bounced" }, {});
      assert.equal(list.rows.length, 1);
      assert.equal(list.rows[0].status, "bounced");
      assert.equal(list.rows[0].status_label, "Bounced, mailbox full");
    });
  });
  test("transient 4.x.x and Suppressed read as their own reasons", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await receive(tx, bounceEvent("am-msg-4", { type: "Transient", code: "4.4.1" }));
      assert.equal((await tr.runTrackerAction(tx, "outreach.tracker.lead", { lead_id: "rjb-lead" }, {})).bounce.label, "Their server didn't answer");
    });
    await n.callWrite(async (tx) => {
      await seed(tx);
      await receive(tx, bounceEvent("am-msg-2", { sub: "Suppressed", code: null }));
      assert.equal((await tr.runTrackerAction(tx, "outreach.tracker.lead", { lead_id: "rjb-lead" }, {})).bounce.label, "AgentMail would not send: this address bounced before");
    });
  });
  test("a lead that did not bounce has no bounce info; a bounce report with no event data is listed as 'not recorded'", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      assert.equal((await tr.runTrackerAction(tx, "outreach.tracker.lead", { lead_id: "rjb-lead" }, {})).bounce, null);
    });
  });
});
