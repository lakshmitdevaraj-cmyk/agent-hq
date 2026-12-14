// The one difference emails-equiv declares for emails.update since 13 Dec: the new code adds the "uses no saved fact" warning and
// changes nothing else in the reasons. No database here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { compare } from "../equiv/compare.mjs";
import { savedFactKnown } from "../equiv/saved-fact.mjs";

const EDITED = "Made-up: you edited this draft.", OPENER = "Made-up: a banned opener.";
const FACT = "Uses no saved fact about them. Made-up rest of the sentence.";
const check = (oldReasons, newReasons) => {
  const o = { body: { data: { review_reasons: oldReasons } } }, n = { body: { data: { review_reasons: newReasons } } };
  return compare(o, n, { known: [savedFactKnown("body.data", o.body.data, n.body.data)] }).same;
};

test("the old reasons plus the saved-fact warning is the declared difference, wherever it sits", () => {
  assert.equal(check([EDITED, OPENER], [EDITED, OPENER, FACT]), true);
  assert.equal(check([EDITED, OPENER], [EDITED, FACT, OPENER]), true);
});

test("anything else still fails: a second extra reason, a lost or changed one, the warning twice, another warning alone", () => {
  assert.equal(check([EDITED, OPENER], [EDITED, OPENER, FACT, "Made-up: something unexpected."]), false);
  assert.equal(check([EDITED, OPENER], [EDITED, FACT]), false);
  assert.equal(check([EDITED, OPENER], [EDITED, "Made-up: reworded.", FACT]), false);
  assert.equal(check([EDITED], [EDITED, FACT, FACT]), false);
  assert.equal(check([EDITED], [EDITED, "Made-up: something unexpected."]), false);
});

test("it works for a row too (no body around it), and missing reasons are not excused", () => {
  const row = (a, b) => compare(a, b, { known: [savedFactKnown("", a, b)] }).same;
  assert.equal(row({ review_reasons: [] }, { review_reasons: [FACT] }), true);
  assert.equal(row({ review_reasons: [EDITED] }, {}), false);
});

// The "hard hit" step writes a body without the saved offer, so the per-step offer check (writing rules v3) speaks too.
test("a step may name one more expected warning; it must be there exactly once, and nothing else", () => {
  const OFFER = "The offer does not match this step. Made-up rest.";
  const step = (a, b) => compare({ review_reasons: a }, { review_reasons: b }, { known: [savedFactKnown("", { review_reasons: a }, { review_reasons: b }, ["The offer does not match this step"])] }).same;
  assert.equal(step([OPENER], [OPENER, OFFER, FACT]), true);
  assert.equal(step([OPENER], [OPENER, FACT]), false, "the named one is missing");
  assert.equal(step([OPENER], [OPENER, OFFER, OFFER, FACT]), false);
  assert.equal(step([OPENER], [OPENER, OFFER, FACT, "Made-up: something unexpected."]), false);
  assert.equal(check([OPENER], [OPENER, OFFER, FACT]), false, "not allowed where it was not named");
});
