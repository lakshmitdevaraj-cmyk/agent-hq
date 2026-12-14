// Fixed, made-up drafts and a scripted fake reviewer for the reviewer library (batch 13 Dec, item 2). The expected outcomes in
// p8-review-golden.json were recorded from the reviewer inside command.ts before it was moved to lib/writer/review.ts.
import { createHash } from "node:crypto";

const lead = (id, extra = {}) => ({ id: `l-${id}`, name: "Made-up Plumbing", category: "Plumber", address: "1 Made Up St, Madeupville, TX 77001", rating: 4.8, reviews_count: 57, email: "owner@madeup.test", website: "https://madeup.test", ...extra });
const email = (id, body_text, extra = {}) => ({ id, subject: "Made-up Plumbing calls", body_text, body_html: "", sequence_position: 1, ...extra });
const item = (id, body, extra = {}, leadExtra = {}) => ({ id, email: email(id, body, extra), lead: lead(id, leadExtra), rctx: { offer: "a free call answering trial", others: [] } });

const GOOD = "Hi there,\n\nYour 4.8 rating from 57 reviews shows people in Madeupville trust your work. When a pipe bursts late at night and you are under a sink, who picks up the next call?\n\nWe answer the phone for plumbers, take the details and pass them to you at once. Want a short example, or a 30-minute free call this week?\n\nLakshmi";

export const oneOffItems = () => [
  item("age", "Hi there,\n\nI see you have been in business since 1998. Want help with calls?\n\nLakshmi"),
  item("ok", GOOD),
  item("bad", GOOD.replace("short example", "long example")),
  item("reword", GOOD.replace("short example", "quick look")),
  item("skipped", GOOD.replace("short example", "sample")),
  item("fact", GOOD, { fact_used: 1, draft_facts: [{ n: 1, text: "rated 4.8 from 57 reviews" }] }),
];

/** Answers by draft id. `skipped` is never answered; `reword` asks for a rewrite, then accepts it. */
export function fakeReviewer(log) {
  const seen = {};
  return (req) => {
    const u = JSON.parse(req.user);
    log.push({ ids: u.DRAFTS ? u.DRAFTS.map((d) => d.ID) : ["sequence"], temperature: req.temperature, system: createHash("sha256").update(req.system).digest("hex").slice(0, 12), user: createHash("sha256").update(req.user).digest("hex").slice(0, 12) });
    if (!u.DRAFTS) return { json: { steps: u.EMAILS.map((e) => ({ step: e.step, verdict: e.step === 2 ? "check" : "ready", reasons: e.step === 2 ? ["Reads like a template."] : [] })) }, model: "fake-model" };
    const results = [];
    for (const d of u.DRAFTS) {
      seen[d.ID] = (seen[d.ID] ?? 0) + 1;
      if (d.ID === "skipped") continue;
      if (d.ID === "bad") results.push({ id: d.ID, verdict: "blocked", reasons: ["Makes a promise we cannot keep."] });
      else if (d.ID === "reword" && seen[d.ID] === 1) results.push({ id: d.ID, verdict: "check", problem: "wording", reasons: ["Stiff wording."], rewrite: { subject: "Made-up Plumbing night calls", body: d.DRAFT.body.replace("quick look", "short example") } });
      else results.push({ id: d.ID, verdict: "ready", reasons: [] });
    }
    return { json: { results }, model: "fake-model" };
  };
}

export const sequence = () => ({
  lead: lead("seq", { owner_name: "Sam Madeup", owner_confidence: "high" }),
  steps: [1, 2, 3, 4].map((step) => ({ step, subject: "calls at night", body: `Hi Sam,\n\nMade-up email number ${step} about calls after hours. Want a short example?\n\nLakshmi` })),
});

/** Outcomes without the clock, ordered by draft id. */
export const tidy = (outcomes) => Object.fromEntries(Object.entries(outcomes).sort(([a], [b]) => a.localeCompare(b)));
