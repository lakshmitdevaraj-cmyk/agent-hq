// Batch 13 Dec, items 1, 2 and 36: Generate emails and Review drafts as runner jobs, on a FAKE Gemini (no key, no network).
// alcance-test, every transaction rolled back. All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p8j-camp";
let n, rj, rn, job, rules, kinds, actions;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
  rn = await import("../../../runner/run.ts");
  job = await import("../../../runner/jobs/writer.ts");
  rules = (await import("../../../netlify/functions/lib/writer/rules.ts")).loadRules();
  kinds = (await import("../../../runner/kinds.ts")).handlers;
  actions = await import("../../../netlify/functions/lib/sql/runneractions.ts");
});
after(() => n?.close());

const GOOD = {
  1: { subject: "missed calls", body: "Hi there,\n\nMade-up Plumbing runs service trucks around Katy, so calls ring out while the crew is under a house. A caller who gets voicemail tries the next plumber.\n\nShiftForge AI sets up an AI receptionist that answers those calls and takes the details.\n\nWould you like a 2-minute recording of an AI receptionist answering a call like yours?" },
  2: { subject: "voicemail", body: "Hi there,\n\nI wrote to you last week about missed calls. When your techs are up in an attic, callers hit voicemail and move on.\n\nWould you like a number you can call to hear an AI receptionist answer for yourself?" },
  3: { subject: "quick demo", body: "Hi there,\n\nI've built a demo AI receptionist for a home-service business. It answers the call, takes the caller's details and books the job.\n\nWould it help if I made a short recording of it answering as Made-up Plumbing?" },
  4: { subject: "last note", body: "Hi there,\n\nThis is my last email. Is someone else the right person for new customer calls? A simple no is fine." },
};

const isReview = (req) => req.user.startsWith("{");
const answer = (req, verdict = "ready") => isReview(req)
  ? { steps: JSON.parse(req.user).EMAILS?.map((e) => ({ step: e.step, verdict, reasons: verdict === "ready" ? [] : ["Made-up reason."] })), results: JSON.parse(req.user).DRAFTS?.map((d) => ({ id: d.ID, verdict, reasons: [] })) }
  : GOOD[Number(/WRITE EMAIL (\d)/.exec(req.user)?.[1] ?? 1)];
const fake = (script = (i, req) => answer(req)) => {
  const calls = [];
  const fn = async (req) => { calls.push(req); const r = script(calls.length, req); if (r instanceof Error) throw r; return { json: r, model: "fake-model" }; };
  fn.calls = calls;
  return fn;
};
const quota = () => Object.assign(new Error("quota"), { kind: "daily_quota", code: "gemini_daily_quota" });

async function seed(tx, leads = 2) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, default_sender_offer, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign p8j', 'plumber', 'Katy, TX', 'US', 'America/Chicago', true, 'Made-up Sender', 'a free trial of call answering', now(), now(), '{}')`;
  for (let i = 1; i <= leads; i++) {
    await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, reviews_count, rating, created_at, stop_state, site_check, data)
             values (${`p8j-l${i}`}, ${CID}, ${`p8j-l${i}`}, 'Made-up Plumbing', ${`owner${i}@madeup-test.com`}, ${`owner${i}@madeup-test.com`}, 'Plumber', '1 Made Up St, Katy, TX 77449', 20, 4.9, now(), 'none',
                     ${tx.json({ real_trade: "plumbing", mentions_24_7: true, chat_widget: null, booking_tool: null })}, '{}')`;
  }
}
const rows = (tx) => tx`select id, lead_id, step, review_status, reviewed_by, review_reasons, subject, body_text, status from emails where campaign_id = ${CID} and not is_duplicate order by lead_id, step`;
const jobRow = async (tx, kind) => (await tx`select status, total, done, made, data from campaign_jobs where campaign_id = ${CID} and kind = ${kind}`)[0];
const run = (tx, kind, handler) => rn.runOnce(tx, { by: "mac", kinds: [kind], out: () => {}, handlers: { [kind]: handler } });
const generate = (tx, gemini, extra = {}) => run(tx, "write_email", job.writeEmailJob({ gemini, rules, ...extra }));
const review = (tx, gemini) => run(tx, "review_drafts", job.reviewDraftsJob({ gemini, rules }));
const enq = (tx, kind, payload = {}) => rj.enqueue(tx, { kind, payload: { campaign_id: CID, ...payload } });
const withTx = (fn) => n.callWrite(fn);

describe("Generate emails as one job per campaign", () => {
  test("the new job kind is known to the app and to the runners", () => {
    assert.ok(actions.RUNNER_KINDS.includes("review_drafts"));
    assert.equal(typeof kinds.review_drafts, "function");
  });

  test("writes four emails for every lead without them, reviews them, and clean ones become Ready", () => withTx(async (tx) => {
    await seed(tx);
    await enq(tx, "write_email");
    const gemini = fake();
    assert.equal((await generate(tx, gemini)).status, "done");
    const e = await rows(tx);
    assert.equal(e.length, 8);
    assert.deepEqual(e.map((x) => x.reviewed_by), Array(8).fill("fake-model"), "the AI reviewed every one");
    assert.ok(e.some((x) => x.review_status === "ready"), "a clean draft becomes Ready");
    const j = await jobRow(tx, "generate");
    assert.equal(j.status, "done");
    assert.equal(j.done, 2);
    assert.equal(j.total, 2);
    assert.equal(j.made, 8);
    assert.equal(j.data.calls.drafter_calls > 0 && j.data.calls.reviewer_calls === 2, true);
    await enq(tx, "write_email");
    const again = fake();
    await generate(tx, again);
    assert.equal(again.calls.length, 0, "nothing left to write or review");
    assert.equal((await rows(tx)).length, 8);
  }));

  test("the daily limit pauses the job and the banner; the next run reviews what was written and does not write it again", () => withTx(async (tx) => {
    await seed(tx);
    await enq(tx, "write_email");
    assert.equal((await generate(tx, fake((i, req) => (isReview(req) ? quota() : answer(req))))).status, "paused");
    assert.equal((await rows(tx)).length, 4, "the first lead's emails are kept");
    const j = await jobRow(tx, "generate");
    assert.equal(j.status, "paused");
    assert.ok(j.data.resume_at);
    assert.deepEqual(j.data.resume_params, { campaign_id: CID });
    await tx`update runner_jobs set paused_until = now() - interval '1 minute' where payload->>'campaign_id' = ${CID}`;
    const gemini = fake();
    assert.equal((await generate(tx, gemini)).status, "done");
    assert.equal((await rows(tx)).length, 8);
    assert.equal(gemini.calls.filter((c) => !isReview(c)).length, 4, "only the second lead is written");
    assert.equal(gemini.calls.filter(isReview).length, 2);
  }));

  test("a key Gemini refuses fails the job with a short code, and the banner says so", () => withTx(async (tx) => {
    await seed(tx, 1);
    await enq(tx, "write_email");
    const r = await generate(tx, fake(() => Object.assign(new Error("no"), { kind: "auth" })));
    assert.equal(r.status, "failed");
    assert.equal((await tx`select error from runner_jobs where payload->>'campaign_id' = ${CID}`)[0].error, "gemini_key_refused");
    assert.equal((await jobRow(tx, "generate")).status, "stopped");
  }));

  test("uses the Drafting model to write and the Reviewer model to review, from Settings", () => withTx(async (tx) => {
    await seed(tx, 1);
    await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ draft_model: "made-draft-model", review_model: "made-review-model" })})
             on conflict (key) do update set data = outreach_settings.data || excluded.data`;
    await enq(tx, "write_email");
    const seen = [];
    const doFetch = async (url, init) => {
      const req = { user: JSON.parse(init.body).contents[0].parts[0].text };
      seen.push(`${isReview(req) ? "review" : "write"} ${/models\/([^:]+):/.exec(String(url))[1]}`);
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer(req)) }] } }] }));
    };
    assert.equal((await run(tx, "write_email", job.writeEmailJob({ rules, fetch: doFetch, env: { GEMINI_API_KEY: "made-up" } }))).status, "done");
    assert.deepEqual([...new Set(seen)].sort(), ["review made-review-model", "write made-draft-model"]);
  }));
});

describe("Review drafts as a job", () => {
  async function drafts(tx) {
    await seed(tx);
    await enq(tx, "write_email");
    await generate(tx, fake((i, req) => answer(req, "check")));
  }
  test("reviews every draft that is not Ready and saves the verdict", () => withTx(async (tx) => {
    await drafts(tx);
    assert.equal((await rows(tx)).filter((x) => x.review_status === "ready").length, 0);
    await enq(tx, "review_drafts");
    const gemini = fake();
    assert.equal((await review(tx, gemini)).status, "done");
    const e = await rows(tx);
    assert.ok(e.filter((x) => x.review_status === "ready").length >= 2);
    assert.equal(gemini.calls.length, 2, "one call per lead");
    const j = await jobRow(tx, "review");
    assert.deepEqual([j.status, j.total, j.done], ["done", 8, 8]);
  }));

  test("only the ticked drafts when ids are given; a hard code finding stays Blocked whatever the AI says", () => withTx(async (tx) => {
    await drafts(tx);
    const [first, , , , fifth] = await rows(tx);
    await tx`update emails set body_text = 'Hi there,\n\nI noticed your website - it caught my eye! Let us connect.', updated_at = now() where id = ${first.id}`;
    await enq(tx, "review_drafts", { email_ids: [first.id] });
    assert.equal((await review(tx, fake())).status, "done");
    const after = await rows(tx);
    assert.equal(after.find((x) => x.id === first.id).review_status, "blocked");
    assert.equal(after.find((x) => x.id === fifth.id).review_status, "check", "not ticked, not touched");
  }));

  test("a one-off draft is reviewed by the one-off reviewer", () => withTx(async (tx) => {
    await seed(tx, 1);
    await tx`insert into emails (id, blob_key, campaign_id, lead_id, to_email, to_key, to_name, subject, body_text, body_html, step, sequence_total, framework, status, review_status, review_reasons, written_by, source, created_at, updated_at, data)
             values ('p8j-one', ${`${CID}/p8j-one`}, ${CID}, 'p8j-l1', 'owner1@madeup-test.com', 'owner1@madeup-test.com', 'Made-up Plumbing', 'Made-up Plumbing calls', ${GOOD[1].body}, '', 1, 1, 'one-off', 'drafted', 'check', '[]'::jsonb, 'lakshmi', 'hand_written', now(), now(), '{}')`;
    await enq(tx, "review_drafts");
    assert.equal((await review(tx, fake())).status, "done");
    const [x] = await rows(tx);
    assert.notEqual(x.reviewed_by, null);
  }));
});
