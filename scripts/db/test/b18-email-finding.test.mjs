// Batch 18 Dec, items 14 and 27: pure checks (no database, no network).
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";

let outreach, mc;
before(async () => {
  await import("../equiv/ts-ext.mjs");
  outreach = await import("../../../netlify/functions/lib/outreach.ts");
  mc = await import("../../../netlify/functions/lib/sql/messagechecks.ts");
});

/** Cloudflare's "email protection": one key byte, then every character XOR the key, as hex. */
const cf = (address, key = 0x5a) => [key, ...[...address].map((c) => c.charCodeAt(0) ^ key)].map((b) => b.toString(16).padStart(2, "0")).join("");

describe("item 14: Cloudflare hidden emails", () => {
  const A = "office@madeup-hidden.com";
  test("data-cfemail and the email-protection link are decoded", () => {
    assert.deepEqual(outreach.extractEmailsFromHtml(`<p><span class="__cf_email__" data-cfemail="${cf(A)}">[email&#160;protected]</span></p>`), [A]);
    assert.deepEqual(outreach.extractEmailsFromHtml(`<a href="/cdn-cgi/l/email-protection#${cf(A, 0x07)}">Email us</a>`), [A]);
  });
  test("junk and broken values are still left out; a page without them is read as before", () => {
    assert.deepEqual(outreach.extractEmailsFromHtml(`<span data-cfemail="${cf("filler@godaddy.com")}">x</span><span data-cfemail="zz">y</span><span data-cfemail="5a">z</span>`), []);
    assert.deepEqual(outreach.extractEmailsFromHtml(`<form><span data-cfemail="${cf(A)}">x</span></form><p>hello@madeup-plain.com</p>`), ["hello@madeup-plain.com"]);
  });
});

describe("item 27: a shortened business address is not someone else's inbox", () => {
  const lead = { name: "Sample River Cooling", owner_name: "Dana Lane", email: "" };
  const ids = (email) => mc.messageChecks("email1", "Hi Dana,\n\nCalls come in while the crew is out. Want a short recording?", { ...lead, email }).map((h) => h.id);
  test("initials, initials with a short tail, and a word of the name inside are the business's", () => {
    for (const email of ["src@gmail.com", "srchvac@gmail.com", "myriver@gmail.com"]) assert.deepEqual(ids(email), [], email);
  });
  test("a person's address is still flagged", () => {
    for (const email of ["robin@gmail.com", "robin.lee@gmail.com", "sr@gmail.com"]) assert.deepEqual(ids(email), ["greeting-recipient"], email);
  });
});
