// P4 part D1: the Gemini backup writer for emails 1-4, on a FAKE Gemini (no key, no network, no credit). alcance-test, every
// transaction rolled back. The prompt is built from docs/writing-rules.md at run time; the free code checks run on every draft;
// a failure goes back to the writer once with the reasons; a backup draft is never "Ready" (it is "Check this"); the Gemini daily
// limit pauses the job (paused until the next Pacific midnight) and never fails the rest.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p4w-camp";
let n, W, rj, rn, lg, loadError;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  try {
    W = {
      rules: await import("../../../netlify/functions/lib/writer/rules.ts"),
      gem: await import("../../../netlify/functions/lib/writer/gemini.ts"),
      checks: await import("../../../netlify/functions/lib/writer/checks.ts"),
      write: await import("../../../netlify/functions/lib/writer/write.ts"),
      evidence: await import("../../../netlify/functions/lib/writer/evidence.ts"),
      job: await import("../../../runner/jobs/writer.ts"),
    };
    rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
    rn = await import("../../../runner/run.ts");
    lg = await import("../../../runner/log.ts");
  } catch (e) { loadError = e; }
});
after(() => n?.close());
const need = () => { if (loadError) throw new Error(`modules did not load: ${loadError.message}`); };

// Drafts that follow the rules (the offers per step are the agreed ones).
const GOOD = {
  1: { subject: "missed calls", body: "Hi there,\n\nMade-up Plumbing runs service trucks around Katy, so calls ring out while the crew is under a house. A caller who gets voicemail tries the next plumber.\n\nShiftForge AI sets up an AI receptionist that answers those calls and takes the details.\n\nWould you like a 2-minute recording of an AI receptionist answering a call like yours?" },
  2: { subject: "voicemail", body: "Hi there,\n\nI wrote to you last week about missed calls. When your techs are up in an attic, callers hit voicemail and move on.\n\nWould you like a number you can call to hear an AI receptionist answer for yourself?" },
  3: { subject: "quick demo", body: "Hi there,\n\nI've built a demo AI receptionist for a home-service business. It answers the call, takes the caller's details and books the job.\n\nWould it help if I made a short recording of it answering as Made-up Plumbing?" },
  4: { subject: "last note", body: "Hi there,\n\nThis is my last email. Is someone else the right person for new customer calls? A simple no is fine." },
};
const BAD = { subject: "Quick question?", body: "Hi there,\n\nI noticed your website - it caught my eye! Let's connect for a quick call." };
const fakeGemini = (script) => {
  const calls = [];
  const fn = async (req) => {
    calls.push(req);
    const r = script(calls.length, req);
    if (r instanceof Error) throw r;
    return { json: r, model: "fake-model" };
  };
  fn.calls = calls;
  return fn;
};
const stepOf = (req) => Number(/WRITE EMAIL (\d)/.exec(req.user)?.[1] ?? 1);

async function seed(tx, o = {}) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign p4w', 'plumber', 'Katy, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now(), now(), '{}')`;
  await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, reviews_count, rating, created_at, stop_state, site_check, data)
           values ('p4w-l1', ${CID}, 'p4w-l1', 'Made-up Plumbing', 'owner@madeup-test.com', 'owner@madeup-test.com', 'Plumber', '1 Made Up St, Katy, TX 77449', ${o.reviews ?? 20}, 4.9, now(), 'none',
                   ${tx.json(o.site_check ?? { real_trade: "plumbing", mentions_24_7: true, chat_widget: null, booking_tool: null })}, '{}')`;
}
const drafts = (tx) => tx`select * from emails where lead_id = 'p4w-l1' and not is_duplicate order by step`;
const runJob = (tx, gemini, lines = []) => rn.runOnce(tx, { by: "mac", kinds: ["write_email"], out: (s) => lines.push(s), handlers: { write_email: W.job.writeEmailJob({ gemini, rules: W.rules.loadRules() }) } });
const enq = (tx, payload) => rj.enqueue(tx, { kind: "write_email", payload: { campaign_id: CID, lead_id: "p4w-l1", ...payload } });

describe("D1: rules, Gemini client, checks", () => {
  test("modules load", () => need());

  test("the prompt is built from docs/writing-rules.md at run time: the file's text is in it, and a changed file changes the prompt", () => {
    need();
    const rules = W.rules.loadRules();
    assert.match(rules, /Writing rules for outreach/);
    const p = W.rules.systemPrompt(rules);
    assert.ok(p.includes("Would you like a number you can call to hear an AI receptionist answer for yourself?"), "email 2 offer comes from the file");
    const changed = W.rules.systemPrompt(rules.replaceAll("Would you like a number you can call", "Want a number to call"));
    assert.ok(changed.includes("Want a number to call") && !changed.includes("Would you like a number you can call"));
    assert.match(W.rules.stepRow(rules, 3), /Would it help if I made a short recording/);
    assert.match(W.rules.stepRow(rules, 4), /No offer/);
  });

  test("the Gemini client: key in a header (never the URL), JSON answer parsed, errors become kinds, the key never appears in an error", async () => {
    need();
    const seen = [];
    const ok = W.gem.realGemini({ GEMINI_API_KEY: "KEY-SECRET-123" }, async (url, init) => { seen.push({ url: String(url), headers: init.headers }); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"subject":"a","body":"b"}' }] } }] }), { status: 200 }); });
    const r = await ok({ system: "s", user: "u" });
    assert.deepEqual(r.json, { subject: "a", body: "b" });
    assert.ok(!seen[0].url.includes("KEY-SECRET-123") && seen[0].headers["x-goog-api-key"] === "KEY-SECRET-123");
    const err = async (status, body, env = { GEMINI_API_KEY: "KEY-SECRET-123" }) => W.gem.realGemini(env, async () => new Response(body, { status }), { sleep: async () => {} })({ system: "s", user: "u" }).then(() => null, (e) => e);
    assert.equal((await err(429, '{"error":{"message":"Quota exceeded for metric ... PerDay"}}')).kind, "daily_quota");
    assert.equal((await err(429, '{"error":{"message":"retry in 5s"}}')).kind, "rate_limited");
    assert.equal((await err(503, "busy")).kind, "unavailable");
    assert.equal((await err(403, "API key not valid KEY-SECRET-123")).kind, "auth");
    assert.equal((await err(200, "x", {})).kind, "auth", "no key = auth error, no call");
    for (const e of [await err(403, "API key not valid KEY-SECRET-123"), await err(429, "PerDay")]) assert.ok(!String(e.message).includes("KEY-SECRET-123"));
  });

  test("offer matches the step: email 1 recording, 2 a number to call, 3 a recording as the business, 4 no offer", () => {
    need();
    const h = (step, body) => W.checks.offerHits(step, body).map((x) => x.id);
    for (const s of [1, 2, 3, 4]) assert.deepEqual(h(s, GOOD[s].body), [], `good ${s}`);
    assert.ok(h(1, GOOD[2].body).length, "email 1 with the email 2 offer");
    assert.ok(h(2, GOOD[1].body).length, "email 2 with the email 1 offer");
    assert.ok(h(3, GOOD[2].body).length);
    assert.ok(h(4, GOOD[1].body).length, "email 4 must have no offer");
    assert.ok(h(2, "Hi there,\n\nI wrote to you last week.").length, "email 2 without any offer");
  });
});

describe("D1: writing one email", () => {
  test("a good draft: one call, no retry; the prompt carries the step's row, the saved facts and NO rating or review count", async () => {
    need();
    const g = fakeGemini((i, req) => GOOD[stepOf(req)]);
    const input = { kind: "draft", campaign: { id: CID }, lead: { name: "Made-up Plumbing", category: "Plumber", address: "1 Made Up St, Katy, TX 77449", rating: 4.9, reviews_count: 312, site_check: { real_trade: "plumbing", mentions_24_7: true } }, framework: "four-step", step: 1, total_steps: 4, previous_steps: [], others: [], drafts_so_far: 0, have: [2, 3, 4] };
    const w = await W.write.writeEmail(input, { gemini: g, rules: W.rules.loadRules() });
    assert.equal(g.calls.length, 1);
    assert.equal(w.subject, "missed calls");
    assert.equal(w.meta.backup_writer, true); assert.equal(w.meta.retried, false);
    const text = g.calls[0].system + g.calls[0].user;
    assert.match(g.calls[0].user, /WRITE EMAIL 1/); assert.match(text, /plumbing/i); assert.match(text, /Katy/);
    assert.ok(!/4\.9|312|rating|reviews?\b/i.test(g.calls[0].user), "no rating or review count is given to the writer");
  });

  test("a draft that breaks the rules goes back once with the reasons; the second answer is used", async () => {
    need();
    const g = fakeGemini((i, req) => (i === 1 ? BAD : GOOD[1]));
    const w = await W.write.writeEmail({ kind: "draft", campaign: {}, lead: { name: "Made-up Plumbing", category: "Plumber" }, framework: "four-step", step: 1, total_steps: 4, previous_steps: [], others: [], drafts_so_far: 0, have: [2, 3, 4] }, { gemini: g, rules: W.rules.loadRules() });
    assert.equal(g.calls.length, 2);
    assert.match(g.calls[1].user, /problems/i); assert.match(g.calls[1].user, /I noticed|caught my eye|dash|question/i);
    assert.equal(w.body_text, GOOD[1].body); assert.equal(w.meta.retried, true);
  });

  test("still bad after the one retry: it is NOT retried again, and the draft is returned for the code checks to block", async () => {
    need();
    const g = fakeGemini(() => BAD);
    const w = await W.write.writeEmail({ kind: "draft", campaign: {}, lead: { name: "Made-up Plumbing" }, framework: "four-step", step: 1, total_steps: 4, previous_steps: [], others: [], drafts_so_far: 0, have: [2, 3, 4] }, { gemini: g, rules: W.rules.loadRules() });
    assert.equal(g.calls.length, 2, "one retry at most");
    assert.equal(w.meta.retried, true); assert.ok(w.meta.hits_after_retry > 0);
  });

  test("a bad answer shape (no body) is a failure code, not a crash", async () => {
    need();
    const g = fakeGemini(() => ({ nothing: true }));
    await assert.rejects(() => W.write.writeEmail({ kind: "draft", campaign: {}, lead: { name: "X" }, framework: "four-step", step: 1, total_steps: 4, previous_steps: [], others: [], drafts_so_far: 0, have: [2, 3, 4] }, { gemini: g, rules: W.rules.loadRules() }), (e) => e.code === "writer_bad_answer");
  });
});

describe("D1: the runner job write_email", () => {
  test("four emails for a lead: saved as 'Check this' (never Ready), the right offer in each, written by gemini, progress 4/4, log has counts only", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      const j = await enq(tx, { framework: "four-step" });
      const g = fakeGemini((i, req) => GOOD[stepOf(req)]);
      const lines = [];
      const res = await runJob(tx, g, lines);
      assert.equal(res.status, "done");
      const rows = await drafts(tx);
      assert.deepEqual(rows.map((r) => r.step), [1, 2, 3, 4]);
      for (const r of rows) {
        assert.equal(r.written_by, "gemini"); assert.equal(r.written_model, "fake-model");
        assert.notEqual(r.review_status, "ready", "never Ready");
        assert.equal(r.status, "drafted");
      }
      assert.ok(rows.every((r) => r.review_status === "check"), "Check this");
      assert.match(rows[0].review_reasons.join(" "), /backup writer/i);
      assert.match(rows[1].body_text, /number you can call/);
      const jr = (await tx`select * from runner_jobs where id = ${j.id}`)[0];
      assert.equal(jr.progress_done, 4); assert.equal(jr.progress_total, 4);
      for (const x of lines) assert.deepEqual(lg.leaks(x), [], x);
      assert.ok(!lines.join("").includes("Made-up"), "no lead name in the log");
    });
  });

  test("one step only: step 2 is written with step 1 as context, and nothing else is touched; a repeat is a no-op (no second call)", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      await enq(tx, { framework: "four-step", step: 1 });
      await runJob(tx, fakeGemini((i, req) => GOOD[stepOf(req)]));
      await enq(tx, { framework: "four-step", step: 2 });
      const g = fakeGemini((i, req) => GOOD[stepOf(req)]);
      await runJob(tx, g);
      assert.equal(g.calls.length, 1);
      assert.match(g.calls[0].user, /EARLIER EMAILS/); assert.match(g.calls[0].user, /voicemail|missed calls/);
      assert.deepEqual((await drafts(tx)).map((r) => r.step), [1, 2]);
      await enq(tx, { framework: "four-step", step: 2 });
      const g2 = fakeGemini(() => { throw new Error("must not be called"); });
      assert.equal((await runJob(tx, g2)).status, "done");
      assert.equal(g2.calls.length, 0);
    });
  });

  test("a draft that is still bad after the retry is saved as Blocked by the code checks (never Ready, never lost)", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      await enq(tx, { framework: "four-step", step: 1 });
      await runJob(tx, fakeGemini(() => BAD));
      const [r] = await drafts(tx);
      assert.equal(r.review_status, "blocked"); assert.equal(r.reviewed_by, "code checks");
    });
  });

  test("the Gemini daily limit pauses the job until tomorrow (Pacific midnight); drafts already made stay; the next job still runs", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx);
      const j = await enq(tx, { framework: "four-step" });
      const g = fakeGemini((i, req) => (i >= 3 ? Object.assign(new Error("limit"), W.gem.quotaError()) : GOOD[stepOf(req)]));
      const lines = [];
      const res = await runJob(tx, g, lines);
      assert.equal(res.status, "paused");
      const jr = (await tx`select * from runner_jobs where id = ${j.id}`)[0];
      assert.equal(jr.status, "paused"); assert.ok(jr.paused_until && jr.paused_until.getTime() > Date.now());
      assert.ok(jr.paused_until.getTime() - Date.now() < 25 * 3600_000);
      assert.deepEqual((await drafts(tx)).map((r) => r.step), [1, 2], "the two written before the limit are kept");
      // another kind of job is not held up
      await rj.enqueue(tx, { kind: "ping", payload: { steps: 1 } });
      const other = await rn.runOnce(tx, { by: "mac", kinds: ["ping"], out: () => {}, handlers: { ping: async () => {} } });
      assert.equal(other.status, "done");
      // after the reset the next job start puts it back, and it finishes the rest only
      await tx`update runner_jobs set paused_until = now() - interval '1 minute' where id = ${j.id}`;
      const g2 = fakeGemini((i, req) => GOOD[stepOf(req)]);
      const again = await runJob(tx, g2);
      assert.equal(again.status, "done");
      assert.deepEqual(g2.calls.map(stepOf), [3, 4]);
      assert.deepEqual((await drafts(tx)).map((r) => r.step), [1, 2, 3, 4]);
      for (const x of lines) assert.deepEqual(lg.leaks(x), [], x);
    });
  });

  test("a flagged lead (too big) is refused with the code fit_flagged and nothing is written; a lead with no email is refused", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, { reviews: 1500 });
      const j = await enq(tx, { framework: "four-step", step: 1 });
      const g = fakeGemini(() => { throw new Error("must not be called"); });
      const res = await runJob(tx, g);
      assert.equal(res.status, "failed");
      assert.equal((await tx`select error from runner_jobs where id = ${j.id}`)[0].error, "fit_flagged");
      assert.equal(g.calls.length, 0); assert.equal((await drafts(tx)).length, 0);
    });
  });

  test("write_email, write_reply and write_social are allowed job kinds; the key is read from the environment only", async () => {
    need();
    const ra = await import("../../../netlify/functions/lib/sql/runneractions.ts");
    for (const k of ["write_email", "write_reply", "write_social"]) assert.ok(ra.RUNNER_KINDS.includes(k), k);
    const { readFileSync } = await import("node:fs");
    const src = ["../../../netlify/functions/lib/writer/gemini.ts", "../../../runner/jobs/writer.ts"].map((f) => readFileSync(new URL(f, import.meta.url), "utf8")).join("\n");
    assert.ok(!/ALCANCE_MASTER_KEY|console\.|process\.stdout|process\.stderr/.test(src));
  });
});

describe("D1: the proof line", () => {
  test("the proof line is read from the rules file, and email 3 using it as written passes the hard checks with no retry", async () => {
    need();
    const rules = W.rules.loadRules();
    assert.match(W.rules.proofLine(rules), /^I've built a demo AI receptionist/);
    const g = fakeGemini(() => GOOD[3]);
    const w = await W.write.writeEmail({ kind: "draft", campaign: {}, lead: { name: "Made-up Plumbing" }, framework: "four-step", step: 3, total_steps: 4, previous_steps: [{ step: 1, subject: "a", body_text: "x".repeat(400) }, { step: 2, subject: "b", body_text: "y".repeat(300) }], others: [], drafts_so_far: 0, have: [1, 2, 4] }, { gemini: g, rules });
    assert.equal(g.calls.length, 1); assert.equal(w.meta.retried, false);
  });
});

describe("D4: a follow-up must refer back (broken follow-up openers)", () => {
  test("email 2 and a social follow-up that do not refer back to the earlier message are sent back once; the good ones are not", async () => {
    need();
    const ch = await import("../../../netlify/functions/lib/writer/checks.ts");
    const sc = await import("../../../netlify/functions/lib/writer/social.ts");
    assert.deepEqual(ch.referBackHits(2, GOOD[2].body), []);
    assert.ok(ch.referBackHits(2, "Hi there,\n\nCallers hit voicemail when techs are up in an attic.\n\nWould you like a number you can call to hear an AI receptionist answer for yourself?").length, "email 2 with no look back");
    assert.deepEqual(ch.referBackHits(1, "anything"), [], "only email 2 needs it");
    assert.deepEqual(sc.referBackHitsSocial("follow_up", `I wrote to you the other day about missed calls. ${"x"}`), []);
    assert.ok(sc.referBackHitsSocial("follow_up", "Callers hit voicemail all the time. Want a 2-minute recording?").length);
    // through the writer: a first answer without the look back is retried once
    const g = fakeGemini((i) => (i === 1 ? { subject: "voicemail", body: "Hi there,\n\nCallers hit voicemail when techs are up in an attic.\n\nWould you like a number you can call to hear an AI receptionist answer for yourself?" } : GOOD[2]));
    const w = await W.write.writeEmail({ kind: "draft", campaign: {}, lead: { name: "Made-up Plumbing" }, framework: "four-step", step: 2, total_steps: 4, previous_steps: [{ step: 1, subject: "a", body_text: "x".repeat(400) }], others: [], drafts_so_far: 0, have: [1, 3, 4] }, { gemini: g, rules: W.rules.loadRules() });
    assert.equal(g.calls.length, 2); assert.equal(w.meta.retried, true);
  });
});
