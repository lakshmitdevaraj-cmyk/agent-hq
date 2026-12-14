// Batch 13 Dec, item 2: the AI reviewer moved from command.ts to lib/writer/review.ts gives the same verdicts as before.
// No database, no network. The golden file was recorded from the old functions; all data is made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../equiv/ts-ext.mjs";
import { fakeReviewer, oneOffItems, sequence, tidy } from "./p8-review-cases.mjs";

const golden = JSON.parse(readFileSync(new URL("./p8-review-golden.json", import.meta.url), "utf8"));
const plain = (x) => JSON.parse(JSON.stringify(x));

test("one-off drafts: the same outcomes, from the same reviewer calls, as the old reviewer", async () => {
  const { reviewMany } = await import("../../../netlify/functions/lib/writer/review.ts");
  const log = [], outcomes = {};
  const fake = fakeReviewer(log);
  await reviewMany(oneOffItems(), { ask: async (req) => fake(req) }, (id, o) => { outcomes[id] = o; });
  assert.deepEqual(plain(tidy(outcomes)), golden.outcomes);
  assert.deepEqual(log, golden.calls.slice(0, log.length), "the same questions, in the same order");
});

test("a four-step sequence: the same verdicts from the same call", async () => {
  const { reviewFourStepLead } = await import("../../../netlify/functions/lib/writer/review.ts");
  const { checkSequence, resolveInputs } = await import("../../../netlify/functions/lib/fourstep.ts");
  const log = [], s = sequence(), inputs = resolveInputs({}, s.lead.name);
  const got = await reviewFourStepLead(s.lead, s.steps, checkSequence(s.steps, inputs, {}), inputs, { ask: async (req) => fakeReviewer(log)(req) });
  assert.deepEqual(plain(got), golden.sequence);
});
