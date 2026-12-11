// UAT round 4, A4 (no database): the offer saved in Settings for a step always counts as the yes/no offer of that step.
import { test } from "node:test";
import assert from "node:assert/strict";
import "../../db/equiv/ts-ext.mjs";

const { DEFAULT_OFFERS, fillOffer } = await import("../../../netlify/functions/lib/offers.ts");
const { checkSequence } = await import("../../../netlify/functions/lib/fourstep.ts");
const { checkEmail } = await import("../../../netlify/functions/lib/writer/checks.ts");
const { checkStep } = await import("../../../netlify/functions/lib/messagerules.ts");

const NAME = "Sample Plumbing Co";
const ASK = "no-asset-ask";
const open = "Hi,\n\nI noticed nothing, you take calls while your crews are out in Sample Town.";
const body = (line) => `${open}\n\n${line}`;
const inp = (offers = DEFAULT_OFFERS) => ({ offers, proofLine: "", namedSources: "" });
const seq = (lines, offers) => checkSequence(lines.map((l, i) => ({ step: i + 1, subject: "missed calls", body: body(l) })), inp(offers));
const asks = (checks) => checks.map((c) => c.hits.some((h) => h.id === ASK));
const v3 = [DEFAULT_OFFERS.email1, DEFAULT_OFFERS.email2, fillOffer(DEFAULT_OFFERS.email3, NAME), "This is my last email. Who is the right person?"];

test("the four v3 offers pass the offer check in their own step", () => {
  assert.deepEqual(asks(seq(v3)), [false, false, false, false]);
  for (const [i, l] of v3.slice(0, 3).entries()) assert.ok(!checkEmail(i + 1, "missed calls", body(l)).some((h) => h.id === ASK), `writer check, email ${i + 1}`);
  const social = checkStep("social_follow_up", `I messaged you last week about missed calls. ${fillOffer(DEFAULT_OFFERS.social, NAME)}`, { channel: "facebook", freeAsset: DEFAULT_OFFERS.social });
  assert.ok(!social.some((h) => h.id === ASK), "social follow-up");
});

test('"would it help" is an offer word, also with small wording differences', () => {
  assert.ok(!checkStep("email3", body("Would it help if I made a quick recording of it answering as Sample?"), { freeAsset: "x" }).some((h) => h.id === ASK));
});

test("a saved offer in other words counts, with the business name filled in and a small difference", () => {
  const offers = { ...DEFAULT_OFFERS, email3: "Is a sample of it answering as [Business] worth a look?" };
  assert.equal(asks(seq([v3[0], v3[1], fillOffer(offers.email3, NAME), v3[3]], offers))[2], false);
  assert.equal(asks(seq([v3[0], v3[1], "Is a short sample of it answering as Sample Plumbing Co worth a look?", v3[3]], offers))[2], false);
});

test("an email with no offer is still flagged", () => {
  assert.deepEqual(asks(seq(["Calls go to voicemail.", v3[1], "Calls go to voicemail.", v3[3]])), [true, false, true, false]);
  assert.ok(checkStep("email3", body("Would it help your crews?"), { freeAsset: DEFAULT_OFFERS.email1, stepOffer: DEFAULT_OFFERS.email3 }).some((h) => h.id === ASK), "a question that is not the offer");
});
