// UAT round 4, A3: the public form page passes the personal link's token on both calls, fills in what the server sends, and shows the
// form's own thank-you text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../../db/equiv/ts-ext.mjs";

const helpers = () => import("../../../src/lib/publicForm.ts");

test("the token is passed through to the API address, and only a token-shaped value", async () => {
  const { formApiUrl } = await helpers();
  assert.equal(formApiUrl("free-demo", "?l=AbC_123-xyzAbC_123-xyz"), "/api/form/free-demo?l=AbC_123-xyzAbC_123-xyz");
  assert.equal(formApiUrl("free-demo", ""), "/api/form/free-demo");
  assert.equal(formApiUrl("free-demo", "?l=a%26x%3D1"), "/api/form/free-demo?l=a%26x%3D1");
});

test("the thank-you is the one in the POST answer", async () => {
  const { thankYouText } = await helpers();
  assert.equal(thankYouText({ thank_you: "We will call you." }), "We will call you.");
  assert.equal(thankYouText({}), "Thank you.");
});

test("the page uses them for GET and POST, fills the prefill and no longer has the hard-coded thank-you", () => {
  const page = readFileSync(new URL("../../../src/pages/PublicForm.tsx", import.meta.url), "utf8");
  assert.equal((page.match(/fetch\(formApiUrl\(slug, search\)/g) ?? []).length, 2);
  assert.match(page, /setValues\(.*form\.prefill/);
  assert.match(page, /thankYouText\(/);
  assert.ok(!/An agent is already on it/.test(page));
});
