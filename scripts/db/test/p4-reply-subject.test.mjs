// Emails 2-4 are replies in email 1's thread: they carry email 1's subject, never their own. The backup writer is not asked for a
// subject on steps 2-4, whatever any writer returns for those steps is replaced by email 1's, and "quick update" is a banned subject.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p4rs-camp";
let n, W, rj, rn, rules, loadError;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  try {
    W = { rules: await import("../../../netlify/functions/lib/writer/rules.ts"), job: await import("../../../runner/jobs/writer.ts") };
    rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
    rn = await import("../../../runner/run.ts");
    rules = await import("../../../netlify/functions/lib/messagerules.ts");
  } catch (e) { loadError = e; }
});
after(() => n?.close());
const need = () => { if (loadError) throw new Error(`modules did not load: ${loadError.message}`); };

const BODY = {
  1: "Hi there,\n\nMade-up Plumbing runs service trucks around Katy, so calls ring out while the crew is under a house. A caller who gets voicemail tries the next plumber.\n\nShiftForge AI sets up an AI receptionist that answers every call.\n\nWould you like a 2-minute recording of an AI receptionist answering a call like yours?",
  2: "Hi there,\n\nI wrote to you last week about missed calls. When your techs are up in an attic, callers hit voicemail and move on.\n\nWould you like a number you can call to hear an AI receptionist answer for yourself?",
  3: "Hi there,\n\nI built an assistant for my own website that answers home-service owners' questions about missed calls and books a discussion call.\n\nWould it help if I made a short recording of it answering as Made-up Plumbing?",
  4: "Hi there,\n\nThis is my last email. Is someone else the right person for new customer calls? A simple no is fine.",
};
// A writer that keeps writing its own subject for every step (what a model might do).
const noisy = () => {
  const calls = [];
  const fn = async (req) => { calls.push(req); const s = Number(/WRITE EMAIL (\d)/.exec(req.user)?.[1] ?? 1); return { json: { subject: s === 1 ? "missed calls" : `step ${s} own subject`, body: BODY[s] }, model: "fake-model" }; };
  fn.calls = calls;
  return fn;
};
async function seed(tx) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign p4rs', 'plumber', 'Katy, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now(), now(), '{}')`;
  await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, category, address, reviews_count, rating, created_at, stop_state, site_check, data)
           values ('p4rs-l1', ${CID}, 'p4rs-l1', 'Made-up Plumbing', 'owner@madeup-test.com', 'owner@madeup-test.com', 'Plumber', '1 Made Up St, Katy, TX 77449', 20, 4.9, now(), 'none',
                   ${tx.json({ real_trade: "plumbing" })}, '{}')`;
}

describe("subjects of replies", () => {
  test("modules load", () => need());

  test("steps 2-4 are saved with email 1's subject even when the writer returns its own; the prompt does not ask for one", () => n.callWrite(async (tx) => {
    need();
    await seed(tx);
    const g = noisy();
    await rj.enqueue(tx, { kind: "write_email", payload: { campaign_id: CID, lead_id: "p4rs-l1", framework: "four-step" } });
    const r = await rn.runOnce(tx, { by: "mac", kinds: ["write_email"], out: () => {}, handlers: { write_email: W.job.writeEmailJob({ gemini: g, rules: W.rules.loadRules() }) } });
    assert.equal(r.status, "done");
    const rows = await tx`select step, subject from emails where lead_id = 'p4rs-l1' and not is_duplicate order by step`;
    assert.deepEqual(rows.map((x) => x.subject), ["missed calls", "missed calls", "missed calls", "missed calls"]);
    assert.ok(g.calls.slice(1).every((c) => /do not write a subject/i.test(c.user)), "later prompts tell the writer not to write a subject");
    assert.ok(!/do not write a subject/i.test(g.calls[0].user), "email 1 still gets a subject");
    assert.ok(g.calls.slice(1).every((c) => /reply in email 1's thread/i.test(c.user)), "later prompts say it is a reply in email 1's thread");
  }));

  test("a writer that returns no subject for steps 2-4 is fine", () => n.callWrite(async (tx) => {
    need();
    await seed(tx);
    const g = async (req) => { const s = Number(/WRITE EMAIL (\d)/.exec(req.user)?.[1] ?? 1); return { json: s === 1 ? { subject: "missed calls", body: BODY[1] } : { body: BODY[s] }, model: "fake-model" }; };
    await rj.enqueue(tx, { kind: "write_email", payload: { campaign_id: CID, lead_id: "p4rs-l1", framework: "four-step" } });
    const r = await rn.runOnce(tx, { by: "mac", kinds: ["write_email"], out: () => {}, handlers: { write_email: W.job.writeEmailJob({ gemini: g, rules: W.rules.loadRules() }) } });
    assert.equal(r.status, "done");
    assert.deepEqual((await tx`select subject from emails where lead_id = 'p4rs-l1' order by step`).map((x) => x.subject), ["missed calls", "missed calls", "missed calls", "missed calls"]);
  }));

  test("\"quick update\" is a banned subject", () => {
    need();
    assert.ok(rules.checkSubject("quick update").some((h) => h.level === "hard"));
    assert.ok(rules.checkSubject("Quick Update").some((h) => h.level === "hard"));
    assert.deepEqual(rules.checkSubject("missed calls").filter((h) => h.level === "hard"), []);
  });
});
