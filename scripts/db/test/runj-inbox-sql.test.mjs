// P3 run J on Neon dev, every transaction rolled back: Inbox Replies (lib/sql/replies.ts `outreach.inbox.list`, the shared
// "waiting" reader lib/sql/replywaiting.ts), the menu badge and the Today tile, and the plain Reply box (`outreach.reply.send`).
// All names and addresses are made up; AgentMail is a stub and a real fetch is refused.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "rj-camp", CID2 = "rj-camp2";
let n, rp, td, tr, ww, realFetch;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  rp = await import("../../../netlify/functions/lib/sql/replies.ts");
  td = await import("../../../netlify/functions/lib/sql/today.ts");
  tr = await import("../../../netlify/functions/lib/sql/tracker.ts");
  ww = await import("../../../netlify/functions/lib/sql/replywaiting.ts");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
});
after(() => { globalThis.fetch = realFetch; return n?.close(); });

let idn = 0;
const run = (tx) => (fn) => fn(tx);
const deps = (o = {}) => ({ newId: () => `rj-id-${++idn}`, ownAddresses: ["me@madeup-own.test"], agentmail: null, baseUrl: "https://madeup-app.test", ...o });
const inbox = (tx, p = {}) => rp.runReplyAction(run(tx), "outreach.inbox.list", p, deps());
const todayDeps = { ownAddresses: [], newId: () => `rj-t-${++idn}` };
const ago = (d, h = 0) => `now() - interval '${d} days' - interval '${h} hours'`;

// lead id → [stop_state, extra lead data, do_not_contact]
const LEADS = {
  "rj-none": ["replied", {}, false], // replied, not sorted
  "rj-empty": ["none", {}, false], // a reply came in, the lead was never marked
  "rj-bounced": ["bounced", {}, false],
  "rj-int": ["replied", { reply_status: "interested" }, false],
  "rj-nn": ["replied", { reply_status: "not_now", check_back_on: "2027-03-04" }, false],
  "rj-dnc": ["do_not_contact", {}, true],
};

async function seed(tx) {
  for (const id of [CID, CID2]) await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
    values (${id}, ${id}, ${`Made-up Campaign ${id}`}, 'plumber', 'Katy, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now(), now(), '{}')`;
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ time_zone: "America/Chicago", postal_address: "1 Made Up Street, Katy, TX 77449" })})
           on conflict (key) do update set data = excluded.data`;
  for (const [id, [stop, data, dnc]] of Object.entries(LEADS)) {
    await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, stop_state, do_not_contact, created_at, data)
             values (${id}, ${id === "rj-bounced" ? CID2 : CID}, ${id}, ${`Made-up Plumbing ${id.slice(3)}`}, ${`owner@${id}.test`}, ${`owner@${id}.test`}, 'Plumber', ${stop}, ${dnc}, now(), ${tx.json(data)})`;
    await tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, to_name, subject, body_text, step, sequence_total, framework, status, agentmail_message_id, agentmail_thread_id, agentmail_inbox_id, sent_at, created_at, updated_at, data)
             values (${`${id}-e1`}, ${`${id}-e1`}, ${id === "rj-bounced" ? CID2 : CID}, ${id}, ${`owner@${id}.test`}, ${`owner@${id}.test`}, ${`Made-up Plumbing ${id.slice(3)}`}, 'plumbing', 'Hello', 1, 4, 'four-step', 'replied',
                     ${`am-msg-${id}`}, ${`am-thread-${id}`}, 'inbox-orig@madeup-agentmail.test', '2026-11-18T15:00:00Z', now(), now(), '{}')`;
  }
}
// reply id → [lead, hoursOrDaysAgo(sql), kind, extra]
async function reply(tx, id, lead, when, o = {}) {
  await tx`insert into replies (id, blob_key, campaign_id, lead_id, original_email_id, agentmail_message_id, agentmail_thread_id, from_address, from_key, subject, body_text, received_at, handled, opt_out, is_test, kind, data)
           values (${id}, ${`${CID}/${id}`}, ${o.campaign ?? CID}, ${lead}, ${lead ? `${lead}-e1` : null}, ${`am-in-${id}`}, ${lead ? `am-thread-${lead}` : null},
                   ${o.from ?? `Pat <owner@${lead ?? "nobody"}.test>`}, ${`owner@${lead ?? "nobody"}.test`}, ${o.subject ?? "Re: plumbing"}, ${o.text ?? "Sounds interesting."},
                   ${tx.unsafe(when)}, ${o.handled ?? false}, ${o.opt_out ?? false}, ${o.kind === "test"}, ${o.kind ?? "person"}, '{}')`;
}
async function seedReplies(tx) {
  await reply(tx, "rj-r-none", "rj-none", ago(1), { text: "Call me about gutters" });
  await reply(tx, "rj-r-none-old", "rj-none", ago(3), { handled: true, text: "Earlier note" }); // "handled" no longer matters
  await reply(tx, "rj-r-empty", "rj-empty", ago(2));
  await reply(tx, "rj-r-bounced", "rj-bounced", ago(2, 5), { campaign: CID2 });
  await reply(tx, "rj-r-int", "rj-int", ago(0, 2));
  await reply(tx, "rj-r-nn", "rj-nn", ago(4));
  await reply(tx, "rj-r-dnc", "rj-dnc", ago(5), { opt_out: true, text: "No thanks, remove us" });
  await reply(tx, "rj-r-nolead", null, ago(10), { text: "Who is this?" });
  await reply(tx, "rj-r-old", "rj-none", ago(40), { text: "A very old reply" });
  await reply(tx, "rj-r-test", "rj-none", ago(1), { kind: "test" });
  await reply(tx, "rj-r-system", null, ago(1), { kind: "system", subject: "Alcance webhook health check" });
  await reply(tx, "rj-r-report", "rj-none", ago(1), { kind: "bounce_report", subject: "Delivery Status Notification (Failure)" });
}
const ids = (r) => r.items.map((x) => x.id);

describe("the waiting definition (Lakshmi, 4 Dec)", () => {
  test("waiting = its lead is not sorted yet (status empty or Replied); Interested, Not now and Do not contact are sorted", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      const r = await inbox(tx, { campaign_id: CID });
      const by = Object.fromEntries(r.items.map((x) => [x.id, x]));
      for (const id of ["rj-r-none", "rj-r-none-old", "rj-r-empty", "rj-r-nolead", "rj-r-old"]) assert.equal(by[id].waiting, true, id);
      assert.equal(by["rj-r-int"].waiting, false);
      assert.equal(by["rj-r-nn"].waiting, false);
      assert.equal(by["rj-r-dnc"].waiting, false, "an opt-out is sorted: Do not contact");
      assert.equal(by["rj-r-none"].lead_status, "not_sorted");
      assert.equal(by["rj-r-empty"].lead_status, "not_sorted");
      assert.equal(by["rj-r-int"].lead_status, "interested");
      assert.equal(by["rj-r-nn"].lead_status, "not_now");
      assert.equal(by["rj-r-nn"].check_back_on, "2027-03-04");
      assert.equal(by["rj-r-dnc"].lead_status, "do_not_contact");
    });
  });
  test("every reply stays in the list; tests, system messages and bounce reports stay out", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      const all = ids(await inbox(tx, { campaign_id: CID }));
      for (const id of ["rj-r-none", "rj-r-none-old", "rj-r-empty", "rj-r-int", "rj-r-nn", "rj-r-dnc", "rj-r-old"]) assert.ok(all.includes(id), id);
      for (const id of ["rj-r-test", "rj-r-report"]) assert.ok(!all.includes(id), `${id} is kept out of the list`);
      const sys = ids(await inbox(tx, { campaign_id: CID, system: true }));
      assert.ok(sys.includes("rj-r-test") && sys.includes("rj-r-report"), "the System and test toggle shows them");
      assert.ok(!sys.includes("rj-r-none"));
    });
  });
  test("sorting a lead takes its replies out of waiting and never hides one (undo puts them back)", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      const before = await inbox(tx, { campaign_id: CID });
      for (const status of ["interested", "not_now", "do_not_contact"]) {
        await tr.runTrackerAction(tx, "outreach.lead.reply_status", { lead_id: "rj-none", status, ...(status === "not_now" ? { check_back_on: "2027-01-05" } : {}) }, {});
        const r = await inbox(tx, { campaign_id: CID });
        assert.equal(r.items.length, before.items.length, `${status}: still the same list`);
        assert.ok(r.items.filter((x) => x.lead_id === "rj-none").every((x) => !x.waiting && x.lead_status === status), status);
        assert.equal(r.counts.waiting, before.counts.waiting - 3, `${status}: three of its replies left waiting`);
      }
      await tr.runTrackerAction(tx, "outreach.lead.reply_status", { lead_id: "rj-none", status: "replied" }, {});
      assert.equal((await inbox(tx, { campaign_id: CID })).counts.waiting, before.counts.waiting);
    });
  });
});

describe("one number: menu badge = Today tile = Inbox 'not sorted yet'", () => {
  const three = async (tx) => ({
    badge: (await td.runTodayAction(tx, "outreach.menu.counts", {}, todayDeps)).replies_waiting,
    tile: (await td.runTodayAction(tx, "outreach.today", {}, todayDeps)).replies.waiting,
    tile2: (await td.runTodayAction(tx, "outreach.today", {}, todayDeps)).tiles.replies_to_answer,
    inbox: (await inbox(tx, {})).counts.waiting,
    inboxFilter: (await inbox(tx, { status: "not_sorted", limit: 5000 })).items.length,
    reader: await ww.waitingCount(tx),
  });
  test("on a fixture: the three numbers equal, and moved by exactly the fixture's waiting replies", async () => {
    await n.callWrite(async (tx) => {
      const b = await three(tx);
      await seed(tx); await seedReplies(tx);
      const a = await three(tx);
      assert.deepEqual([a.badge, a.tile, a.tile2, a.inbox, a.inboxFilter, a.reader], Array(6).fill(a.badge));
      // none, none-old, old, empty, nolead, and the bounced lead's reply (a bounced lead is not sorted either)
      assert.equal(a.badge - b.badge, 6);
    });
  });
  test("on dev as it stands the three numbers equal", async () => {
    const t = await n.call((tx) => three(tx));
    assert.deepEqual([t.badge, t.tile, t.tile2, t.inbox, t.inboxFilter, t.reader], Array(6).fill(t.badge));
  });
  test("the Today list of waiting replies is the same set", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      const items = (await td.runTodayAction(tx, "outreach.today", {}, todayDeps)).replies.items;
      assert.ok(items.length <= 10);
      const waitingIds = new Set((await inbox(tx, { status: "not_sorted", limit: 5000 })).items.map((x) => x.id));
      for (const i of items) assert.ok(waitingIds.has(i.id), "every listed reply is a waiting one");
    });
  });
});

describe("the Inbox list: order, filters, search", () => {
  test("waiting first, then newest first", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      const r = await inbox(tx, { campaign_id: CID });
      const flags = r.items.map((x) => x.waiting);
      assert.deepEqual(flags, [...flags].sort((a, b) => Number(b) - Number(a)), "all waiting ones before any sorted one");
      for (const group of [true, false]) {
        const t = r.items.filter((x) => x.waiting === group).map((x) => Date.parse(x.received_at));
        assert.deepEqual(t, [...t].sort((a, b) => b - a), `newest first inside waiting=${group}`);
      }
      assert.equal(r.items[0].id, "rj-r-none", "the newest waiting reply is first");
    });
  });
  test("Reply status filter: Not sorted yet · Interested · Not now · Do not contact · All", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      const f = async (status) => ids(await inbox(tx, { campaign_id: CID, status }));
      assert.deepEqual((await f("not_sorted")).sort(), ["rj-r-empty", "rj-r-nolead", "rj-r-none", "rj-r-none-old", "rj-r-old"].sort());
      assert.deepEqual(await f("interested"), ["rj-r-int"]);
      assert.deepEqual(await f("not_now"), ["rj-r-nn"]);
      assert.deepEqual(await f("do_not_contact"), ["rj-r-dnc"]);
      assert.equal((await f("all")).length, 8);
      assert.equal((await f(undefined)).length, 8);
    });
  });
  test("Campaign and Date filters", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      assert.deepEqual(ids(await inbox(tx, { campaign_id: CID2 })), ["rj-r-bounced"]);
      const d7 = ids(await inbox(tx, { campaign_id: CID, days: 7 }));
      assert.ok(d7.includes("rj-r-none") && d7.includes("rj-r-dnc") && !d7.includes("rj-r-nolead") && !d7.includes("rj-r-old"), "last 7 days");
      const d30 = ids(await inbox(tx, { campaign_id: CID, days: 30 }));
      assert.ok(d30.includes("rj-r-nolead") && !d30.includes("rj-r-old"), "last 30 days");
      assert.ok(ids(await inbox(tx, { campaign_id: CID })).includes("rj-r-old"), "all time");
    });
  });
  test("search: business name, sender email, reply text", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      const s = async (q) => ids(await inbox(tx, { campaign_id: CID, search: q }));
      assert.deepEqual((await s("Plumbing none")).sort(), ["rj-r-none", "rj-r-none-old", "rj-r-old"].sort(), "business");
      assert.deepEqual(await s("owner@rj-int.test"), ["rj-r-int"], "sender email");
      assert.deepEqual(await s("gutters"), ["rj-r-none"], "reply text");
      assert.deepEqual(await s("GUTTERS"), ["rj-r-none"], "not case sensitive");
      assert.deepEqual(await s("zzz-nothing"), []);
      assert.deepEqual(await s("100%_"), [], "a % or _ is plain text, not a wildcard");
    });
  });
});

describe("plain Reply box: outreach.reply.send", () => {
  const stub = () => { const posts = []; return { posts, api: { inbox: async () => ({ inbox_id: "x" }), post: async (path, body) => { posts.push({ path, body }); return { ok: true, message_id: "out-1", thread_id: "am-thread-rj-none" }; } } }; };
  const send = (tx, p, d) => rp.runReplyAction(run(tx), "outreach.reply.send", p, d);

  test("the preview asks first: it shows to, subject, the text with the footer and the inbox, and sends nothing", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      const s = stub();
      const pv = await send(tx, { id: "rj-r-none", text: "Thanks, Thursday works.", preview: true }, deps({ agentmail: s.api }));
      assert.equal(pv.preview, true);
      assert.equal(pv.to, "owner@rj-none.test");
      assert.equal(pv.subject, "Re: plumbing");
      assert.equal(pv.inbox_id, "inbox-orig@madeup-agentmail.test", "the inbox the original email used");
      assert.equal(pv.thread_id, "am-thread-rj-none");
      assert.match(pv.text, /^Thanks, Thursday works\./);
      assert.equal(pv.text.split("1 Made Up Street").length - 1, 1, "the footer once");
      assert.equal(s.posts.length, 0, "nothing was sent");
      assert.equal((await tx`select count(*)::int as n from replies where id = 'rj-r-none' and data ? 'our_reply'`)[0].n, 0);
    });
  });
  test("sending goes out in the same thread from the original inbox, with the footer once, and is logged", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      const s = stub();
      const r = await send(tx, { id: "rj-r-none", text: "Thanks, Thursday works." }, deps({ agentmail: s.api }));
      assert.equal(r.sent, true);
      assert.equal(s.posts.length, 1);
      assert.equal(s.posts[0].path, "/inboxes/inbox-orig%40madeup-agentmail.test/messages/am-in-rj-r-none/reply");
      assert.equal(s.posts[0].body.text.split("1 Made Up Street").length - 1, 1);
      assert.equal(s.posts[0].body.html.split("1 Made Up Street").length - 1, 1);
      const [row] = await tx`select data from replies where id = 'rj-r-none'`;
      assert.equal(row.data.our_reply.inbox_id, "inbox-orig@madeup-agentmail.test");
      assert.equal((await tx`select count(*)::int as n from activity where details->>'reply_id' = 'rj-r-none' and summary like 'Replied to%'`)[0].n, 1);
      // a second answer to the same message asks for an explicit resend
      await assert.rejects(send(tx, { id: "rj-r-none", text: "Again" }, deps({ agentmail: s.api })), (e) => e.status === 400 && /already sent/i.test(e.message));
    });
  });
  test("an empty box, a do-not-contact lead, an opt-out reply and a missing key are refused; nothing is sent", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      const s = stub();
      const d = deps({ agentmail: s.api });
      await assert.rejects(send(tx, { id: "rj-r-none", text: "  " }, d), (e) => e.status === 400);
      await assert.rejects(send(tx, { id: "rj-r-dnc", text: "Sorry!" }, d), (e) => e.status === 400);
      await tr.runTrackerAction(tx, "outreach.lead.reply_status", { lead_id: "rj-empty", status: "do_not_contact" }, {});
      await assert.rejects(send(tx, { id: "rj-r-empty", text: "Hi" }, d), (e) => e.status === 400 && /do-not-contact/.test(e.message));
      await assert.rejects(send(tx, { id: "rj-r-int", text: "Hi" }, deps({ agentmail: null })), (e) => e.status === 400 && /key/i.test(e.message));
      assert.equal(s.posts.length, 0);
    });
  });
  test("Reply works on a reply whose lead is already sorted (Interested)", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      const s = stub();
      const r = await send(tx, { id: "rj-r-int", text: "Great, here is the link." }, deps({ agentmail: s.api }));
      assert.equal(r.sent, true);
      assert.equal(s.posts.length, 1);
    });
  });
  test("the AI Draft reply still answers 501 on the database", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx); await seedReplies(tx);
      await assert.rejects(rp.runReplyAction(run(tx), "outreach.reply.draft", { id: "rj-r-none" }, deps()), (e) => e.status === 501);
    });
  });
});
