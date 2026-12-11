// 11 Dec: email 1's default offer is the whole closing line, and an email 1 that offers a recording "for / as [Business]"
// (email 3's offer) is flagged. Pure rules, made-up business only.
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";

const LINE = "Would you like a 2-minute recording of an AI receptionist answering a call like yours?";
const mail = (close) => `Hi there,\n\nYour crews cover the whole town. Calls that land while you are on a job often go to the next company. I help plumbers keep those calls.\n\n${close}`;
let O, F, R;
before(async () => {
  await import("../equiv/ts-ext.mjs");
  const lib = "../../../netlify/functions/lib";
  O = await import(`${lib}/offers.ts`);
  F = await import(`${lib}/fourstep.ts`);
  R = await import(`${lib}/messagerules.ts`);
});
const ids = (body, offers) => O.emailOfferHits(1, body, offers).map((h) => h.id);

describe("email 1 offer", () => {
  test("the default is the full line; a saved old default counts as unsaved", () => {
    assert.equal(O.DEFAULT_OFFERS.email1, LINE);
    assert.equal(F.resolveInputs({ offer_email1: "2-minute recording" }, "x").offers.email1, LINE);
    assert.equal(F.resolveInputs({ offer_email1: "My own question?" }, "x").offers.email1, "My own question?");
    assert.ok(R.RULES_VERSION >= 12);
  });
  test("the full line passes", () => assert.deepEqual(ids(mail(LINE)), []));
  test("a call 'for Acme Air' or 'as Acme Air' is flagged, also when the saved offer is short", () => {
    const forAcme = "Would you like a 2-minute recording of an AI receptionist answering a call for Acme Air?";
    const asAcme = "Would you like a 2-minute recording of an AI receptionist answering as Acme Air?";
    for (const close of [forAcme, asAcme]) {
      assert.ok(ids(mail(close)).includes("offer_step1_wrong"), close);
      assert.ok(ids(mail(close), { ...O.DEFAULT_OFFERS, email1: "2-minute recording" }).includes("offer_step1_wrong"), `short offer: ${close}`);
    }
    assert.ok(!ids(mail("Would a 2-minute recording be useful for your team?"), { ...O.DEFAULT_OFFERS, email1: "2-minute recording" }).includes("offer_step1_wrong"));
  });
});
