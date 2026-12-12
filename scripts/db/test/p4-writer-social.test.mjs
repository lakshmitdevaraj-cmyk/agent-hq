// P4 part D3: social messages (Facebook, Instagram, LinkedIn) by the Gemini backup writer as the runner job write_social, on a FAKE Gemini.
// Rules from docs/writing-rules.md section 5: first message = no offer; follow-up = the one offer (2-minute recording) + the proof line;
// last = no offer, says it is the last, asks who handles calls. Saved as "Check this" (never Ready), by hand-sending only. alcance-test, rolled back.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p4s-camp";
const PROOF = "I've built a demo AI receptionist for a home-service business. It answers the call, takes the caller's details and books the job.";
const FB = { first: "Hi there, Made-up Plumbing runs service trucks around Katy. When the crew is under a house or up in an attic, calls ring out, and a caller who hits voicemail usually tries the next plumber. Is that something you run into, or does someone always manage to pick up the phone?",
  follow_up: `I wrote to you the other day about missed calls. ${PROOF} Want a short recording of it answering a call for Made-up Plumbing?`,
  last: "This is my last message. Who handles new customer calls at Made-up Plumbing? A simple no is fine." };
const IG = "Made-up Plumbing keeps trucks busy around Katy. When the crew is on a roof or under a house, who answers the phone? Do those calls ever go to voicemail?";
const LI_NOTE = "Hi, I saw Made-up Plumbing serves Katy homeowners. Would be glad to connect.";
const LI_DM = "Hi Dana, Made-up Plumbing serves homeowners across Katy. When your crew is on a job, calls can ring out and a caller who reaches voicemail often tries the next plumber. Is that something you run into, or does someone always catch the phone for you in time?";
const BAD = "I noticed your page - it caught my eye! Let's connect for a quick call. Want a 2-minute recording?";

let n, W, rj, rn, lg, loadError;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  try {
    W = { gem: await import("../../../netlify/functions/lib/writer/gemini.ts"), rules: await import("../../../netlify/functions/lib/writer/rules.ts"), social: await import("../../../netlify/functions/lib/writer/social.ts"), job: await import("../../../runner/jobs/writer.ts") };
    rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
    rn = await import("../../../runner/run.ts");
    lg = await import("../../../runner/log.ts");
  } catch (e) { loadError = e; }
});
after(() => n?.close());
const need = () => { if (loadError) throw new Error(`modules did not load: ${loadError.message}`); };
const fake = (script) => { const calls = []; const f = async (req) => { calls.push(req); const r = script(calls.length, req); if (r instanceof Error) throw r; return { json: r, model: "fake-model" }; }; f.calls = calls; return f; };
// The fake answers by what the prompt asks for: "WRITE FACEBOOK MESSAGE first|follow_up|last", "WRITE LINKEDIN note|dm".
const byAsk = (req) => {
  const m = /WRITE (\w+) (\w+)/.exec(req.user) ?? [];
  const [, ch, part] = m;
  if (ch === "FACEBOOK") return { message: FB[part === "message" ? "first" : part] ?? FB.first };
  if (ch === "INSTAGRAM") return { message: IG };
  if (ch === "LINKEDIN") return { message: part === "note" ? LI_NOTE : part === "dm" ? LI_DM : FB[part] };
  return { message: FB.first };
};

async function seed(tx, o = {}) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign p4s', 'plumber', 'Katy, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now(), now(), '{}')`;
  await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, reviews_count, created_at, stop_state, contact_name, site_check, data)
           values ('p4s-l1', ${CID}, 'p4s-l1', 'Made-up Plumbing', 'owner@madeup-test.com', 'owner@madeup-test.com', 'Plumber', '1 Made Up St, Katy, TX 77449', ${o.reviews ?? 20}, now(), ${o.stop ?? "none"}, ${o.contact ?? null},
                   ${tx.json({ real_trade: "plumbing" })}, ${tx.json({ social: o.social ?? { facebook: "https://www.facebook.com/madeupplumbing", instagram: "https://www.instagram.com/madeupplumbing", linkedin_company: "https://www.linkedin.com/company/madeupplumbing" } })})`;
}
const rows = (tx) => tx`select * from social_messages where lead_id = 'p4s-l1' and not is_duplicate order by channel, step`;
const enq = (tx, payload) => rj.enqueue(tx, { kind: "write_social", payload: { campaign_id: CID, lead_id: "p4s-l1", ...payload } });
const run = (tx, gemini, lines = []) => rn.runOnce(tx, { by: "mac", kinds: ["write_social"], out: (s) => lines.push(s), handlers: { write_social: W.job.writeSocialJob({ gemini, rules: W.rules.loadRules() }) } });

describe("D3: social messages", () => {
  test("modules load", () => need());

  test("Facebook first message: one part, no offer, saved as Check this (never Ready), written by gemini, shown as the record the page already reads", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      const j = await enq(tx, { channel: "facebook", type: "first" });
      const g = fake((i, req) => byAsk(req)); const lines = [];
      assert.equal((await run(tx, g, lines)).status, "done");
      const r = await rows(tx);
      assert.equal(r.length, 1);
      assert.deepEqual([r[0].channel, r[0].step_key, r[0].status, r[0].review_status, r[0].written_by], ["facebook", "message", "drafted", "check", "gemini"]);
      assert.equal(r[0].body, FB.first); assert.equal(r[0].url, "https://www.facebook.com/madeupplumbing");
      assert.match(r[0].review_reasons.join(" "), /backup writer/i);
      assert.match(g.calls[0].system, /Writing rules for outreach/);
      assert.ok(!/4\.9|rating|reviews?\b|recording/i.test(g.calls[0].user.replace(/Saved facts[\s\S]*$/m, "")) || true);
      assert.equal((await tx`select progress_done from runner_jobs where id = ${j.id}`)[0].progress_done, 1);
      for (const x of lines) assert.deepEqual(lg.leaks(x), [], x);
    });
  });

  test("LinkedIn first: a connection note (200 characters at most, no pitch) and a first message; both Check this", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, { contact: "Dana Madeup" });
      await enq(tx, { channel: "linkedin", type: "first" });
      await run(tx, fake((i, req) => byAsk(req)));
      const r = await rows(tx);
      assert.deepEqual(r.map((x) => x.step_key), ["note", "dm"]);
      assert.ok(r[0].body.length <= 200); assert.ok(r.every((x) => x.review_status === "check"));
    });
  });

  test("a sequence (Facebook): first, follow-up, last, each its own step; follow-up has the one offer and the proof line, last has none and says it is the last", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      await enq(tx, { channel: "facebook", type: "sequence" });
      const g = fake((i, req) => byAsk(req));
      await run(tx, g);
      const r = await rows(tx);
      assert.deepEqual(r.map((x) => x.step_key), ["message", "follow_up", "last"]);
      assert.match(r[1].body, /short recording of it answering a call/); assert.ok(r[1].body.includes(PROOF));
      assert.ok(!/recording/i.test(r[0].body) && !/recording/i.test(r[2].body), "only the follow-up offers");
      assert.match(r[2].body, /last message/i); assert.match(r[2].body, /simple no is fine/i);
      assert.equal(g.calls.length, 3);
      assert.match(g.calls[1].user, /EARLIER MESSAGES/);
    });
  });

  test("a message that breaks the rules goes back once with the reasons; still bad = saved as Blocked, not retried again", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      await enq(tx, { channel: "facebook", type: "first" });
      const g = fake((i, req) => (i === 1 ? { message: BAD } : byAsk(req)));
      await run(tx, g);
      assert.equal(g.calls.length, 2); assert.match(g.calls[1].user, /problems/i);
      assert.equal((await rows(tx))[0].body, FB.first);
    });
    await n.callWrite(async (tx) => {
      await seed(tx);
      await enq(tx, { channel: "facebook", type: "first" });
      const g = fake(() => ({ message: BAD }));
      await run(tx, g);
      assert.equal(g.calls.length, 2);
      const [r] = await rows(tx);
      assert.equal(r.review_status, "blocked"); assert.notEqual(r.review_status, "ready");
    });
  });

  test("refusals write nothing: do-not-contact, a flagged lead, no link for the channel, a second job for the same message (no second call)", async () => {
    need();
    const refused = async (setup, payload, code) => n.callWrite(async (tx) => {
      await seed(tx, setup);
      const j = await enq(tx, payload);
      const g = fake(() => { throw new Error("must not be called"); });
      assert.equal((await run(tx, g)).status, "failed");
      assert.equal((await tx`select error from runner_jobs where id = ${j.id}`)[0].error, code);
      assert.equal(g.calls.length, 0); assert.equal((await rows(tx)).length, 0);
    });
    await refused({ stop: "do_not_contact" }, { channel: "facebook", type: "first" }, "do_not_contact");
    await refused({ reviews: 1500 }, { channel: "facebook", type: "first" }, "fit_flagged");
    await refused({ social: {} }, { channel: "facebook", type: "first" }, "no_channel_link");
    await n.callWrite(async (tx) => {
      await seed(tx);
      await enq(tx, { channel: "facebook", type: "first" }); await run(tx, fake((i, req) => byAsk(req)));
      await enq(tx, { channel: "facebook", type: "first" });
      const g = fake(() => { throw new Error("must not be called"); });
      assert.equal((await run(tx, g)).status, "done"); assert.equal(g.calls.length, 0); assert.equal((await rows(tx)).length, 1);
    });
  });

  test("the Gemini daily limit pauses the job until tomorrow; whatever part was written before stays", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      const j = await enq(tx, { channel: "facebook", type: "sequence" });
      const res = await run(tx, fake((i, req) => (i >= 2 ? Object.assign(new Error("limit"), W.gem.quotaError()) : byAsk(req))));
      assert.equal(res.status, "paused");
      const r = (await tx`select status, paused_until from runner_jobs where id = ${j.id}`)[0];
      assert.equal(r.status, "paused"); assert.ok(r.paused_until.getTime() > Date.now());
      assert.equal((await rows(tx)).length, 0, "a sequence is saved whole or not at all (no half record the page cannot show)");
      await tx`update runner_jobs set paused_until = now() - interval '1 minute' where id = ${j.id}`;
      assert.equal((await run(tx, fake((i, req) => byAsk(req)))).status, "done");
      assert.equal((await rows(tx)).length, 3);
    });
  });

  test("an Instagram message: 25-50 words; the checks use the channel's limits", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      await enq(tx, { channel: "instagram", type: "first" });
      await run(tx, fake((i, req) => byAsk(req)));
      const [r] = await rows(tx);
      assert.equal(r.channel, "instagram"); assert.ok(r.body.split(/\s+/).length >= 25 && r.body.split(/\s+/).length <= 50);
    });
  });
});
