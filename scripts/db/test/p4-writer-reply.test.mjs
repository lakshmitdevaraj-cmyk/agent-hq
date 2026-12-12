// P4 part D2: reply drafts by the Gemini backup writer ("Draft reply" in the Inbox), as the runner job write_reply, on a FAKE Gemini.
// The two short parts come from Gemini (rules file in the prompt), code adds the greeting, three call times and the booking link.
// Stored on the reply (data.reply_draft) as "Check this"; never sent. alcance-test, every transaction rolled back.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p4r2-camp";
let n, W, rj, rn, lg, loadError;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  try {
    W = {
      gem: await import("../../../netlify/functions/lib/writer/gemini.ts"),
      rules: await import("../../../netlify/functions/lib/writer/rules.ts"),
      reply: await import("../../../netlify/functions/lib/writer/reply.ts"),
      job: await import("../../../runner/jobs/writer.ts"),
      replies: await import("../../../netlify/functions/lib/sql/replies.ts"),
    };
    rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
    rn = await import("../../../runner/run.ts");
    lg = await import("../../../runner/log.ts");
  } catch (e) { loadError = e; }
});
after(() => n?.close());
const need = () => { if (loadError) throw new Error(`modules did not load: ${loadError.message}`); };
const fake = (script) => { const calls = []; const f = async (req) => { calls.push(req); const r = script(calls.length, req); if (r instanceof Error) throw r; return { json: r, model: "fake-model" }; }; f.calls = calls; return f; };
const GOOD = { answer: "Yes, a recording sounds good, I can send it over.", why_call: "A short call lets you hear it answer a call for your business." };

async function seed(tx, o = {}) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign p4r2', 'plumber', 'Katy, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now(), now(), '{}')`;
  await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, created_at, stop_state, contact_name, site_check, data)
           values ('p4r2-l1', ${CID}, 'p4r2-l1', 'Made-up Plumbing', 'owner@madeup-test.com', 'owner@madeup-test.com', 'Plumber', '1 Made Up St, Katy, TX 77449', now(), 'replied', ${o.contact ?? null}, '{}', '{}')`;
  await tx`insert into emails ${tx({ id: "p4r2-e1", blob_key: `${CID}/p4r2-e1`, campaign_id: CID, lead_id: "p4r2-l1", to_email: "owner@madeup-test.com", to_key: "owner@madeup-test.com", subject: "missed calls", body_text: "Hi there, first email text.", body_html: "<p>x</p>", sender_name: "Made-up Sender", step: 1, sequence_total: 4, framework: "four-step", status: "sent", is_duplicate: false, sent_at: new Date(), created_at: new Date(), updated_at: new Date(), data: tx.json({}) })}`;
  await tx`insert into replies (id, blob_key, campaign_id, lead_id, original_email_id, from_address, from_key, subject, body_text, received_at, kind, data)
           values ('p4r2-r1', 'p4r2-r1', ${CID}, 'p4r2-l1', 'p4r2-e1', ${o.from ?? '"Pat Madeup" <owner@madeup-test.com>'}, 'owner@madeup-test.com', 'Re: missed calls', ${o.text ?? "Sounds interesting. Can you send the recording?"}, now(), 'person', '{}')`;
  const [cur] = await tx`select data from outreach_settings where key = 'settings'`;
  await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ ...(cur?.data ?? {}), booking_link: o.link === null ? "" : "https://book.madeup-test.com/call", time_zone: "America/Chicago" })})
           on conflict (key) do update set data = excluded.data`;
}
const stored = async (tx) => (await tx`select data->'reply_draft' as d from replies where id = 'p4r2-r1'`)[0].d;
const enq = (tx) => rj.enqueue(tx, { kind: "write_reply", payload: { reply_id: "p4r2-r1" } });
const run = (tx, gemini, lines = []) => rn.runOnce(tx, { by: "mac", kinds: ["write_reply"], out: (s) => lines.push(s), handlers: { write_reply: W.job.writeReplyJob({ gemini, rules: W.rules.loadRules() }) } });

describe("D2: reply drafts", () => {
  test("modules load", () => need());

  test("a draft is stored on the reply: greeting by the sender's first name, their answer, why a call helps, three call times, the booking link; 'Check this'; written by gemini", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      const j = await enq(tx);
      const g = fake(() => GOOD); const lines = [];
      assert.equal((await run(tx, g, lines)).status, "done");
      const d = await stored(tx);
      assert.match(d.text, /^Hi Pat,/);
      assert.ok(d.text.includes(GOOD.answer) && d.text.includes(GOOD.why_call));
      assert.equal(d.slots.length, 3); for (const s of d.slots) assert.ok(d.text.includes(s.text));
      assert.ok(d.text.includes("https://book.madeup-test.com/call"));
      assert.deepEqual([d.status, d.written_by, d.written_model], ["check", "gemini", "fake-model"]);
      assert.ok(!(await tx`select 1 from emails where status = 'sent' and body_text like '%book.madeup%'`).length, "nothing was sent");
      assert.equal(g.calls.length, 1);
      assert.match(g.calls[0].system, /Writing rules for outreach/); assert.match(g.calls[0].user, /recording/);
      const rec = W.replies.replyRecord((await tx`select * from replies where id = 'p4r2-r1'`)[0]);
      assert.ok(rec.reply_draft, "the page sees it on the reply record");
      assert.equal((await tx`select progress_done from runner_jobs where id = ${j.id}`)[0].progress_done, 1);
      for (const x of lines) assert.deepEqual(lg.leaks(x), [], x);
    });
  });

  test("a confirmed owner name greets; no name at all gives 'Hi there,'", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, { contact: "Dana Madeup", from: "owner@madeup-test.com" });
      await enq(tx); await run(tx, fake(() => GOOD));
      assert.match((await stored(tx)).text, /^Hi Dana,/);
    });
    await n.callWrite(async (tx) => {
      await seed(tx, { from: "owner@madeup-test.com" });
      await enq(tx); await run(tx, fake(() => GOOD));
      assert.match((await stored(tx)).text, /^Hi there,/);
    });
  });

  test("a draft that names a day or time, or runs long, goes back once; if it still does, the offending sentences are cut (the times are listed separately)", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      await enq(tx);
      const g = fake((i) => (i === 1 ? { answer: "Yes, call me tomorrow at 3pm.", why_call: "It helps you." } : GOOD));
      await run(tx, g);
      assert.equal(g.calls.length, 2); assert.match(g.calls[1].user, /problems/i);
      assert.ok(!/tomorrow|3pm/i.test((await stored(tx)).text.split("\n").slice(0, 4).join(" ")));
    });
    await n.callWrite(async (tx) => {
      await seed(tx);
      await enq(tx);
      const g = fake(() => ({ answer: "Yes, call me tomorrow at 3pm. Happy to chat.", why_call: "It helps you." }));
      await run(tx, g);
      assert.equal(g.calls.length, 2, "one retry at most");
      assert.ok(!/tomorrow|3pm/i.test((await stored(tx)).text));
    });
  });

  test("no booking link in Settings: the job stops with the code settings_missing and stores nothing", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, { link: null });
      const j = await enq(tx);
      const g = fake(() => { throw new Error("must not be called"); });
      assert.equal((await run(tx, g)).status, "failed");
      assert.equal((await tx`select error from runner_jobs where id = ${j.id}`)[0].error, "settings_missing");
      assert.equal(await stored(tx), null); assert.equal(g.calls.length, 0);
    });
  });

  test("a reply from someone who opted out is not drafted; a reply with no text is not drafted", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      await tx`update replies set opt_out = true where id = 'p4r2-r1'`;
      const j = await enq(tx);
      assert.equal((await run(tx, fake(() => GOOD))).status, "failed");
      assert.equal((await tx`select error from runner_jobs where id = ${j.id}`)[0].error, "opted_out");
    });
    await n.callWrite(async (tx) => {
      await seed(tx, { text: "" });
      const j = await enq(tx);
      assert.equal((await run(tx, fake(() => GOOD))).status, "failed");
      assert.equal((await tx`select error from runner_jobs where id = ${j.id}`)[0].error, "reply_empty");
    });
  });

  test("the Gemini daily limit pauses the job until tomorrow", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      const j = await enq(tx);
      assert.equal((await run(tx, fake(() => Object.assign(new Error("limit"), W.gem.quotaError())))).status, "paused");
      const r = (await tx`select status, paused_until from runner_jobs where id = ${j.id}`)[0];
      assert.equal(r.status, "paused"); assert.ok(r.paused_until.getTime() > Date.now());
    });
  });
});
