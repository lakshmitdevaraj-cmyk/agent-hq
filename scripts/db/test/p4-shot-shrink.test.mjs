// P4 fix after part C: a homepage picture over 60 KB is shrunk in steps (smaller size first, then lower quality) until it fits;
// "too big" only when even the smallest step fails. The page function runs inside Apify's browser, so here it runs against a fake page
// whose picture size depends on the viewport and the quality (a busy page). No network, no database.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import "../equiv/ts-ext.mjs";

const { BROWSER_PAGE_FUNCTION } = await import("../../../netlify/functions/lib/browsercheck.ts");
const LIMIT = 61440;
const run = async (bytesFor) => {
  const calls = [];
  let vp = { width: 1280, height: 800 };
  const page = {
    setViewportSize: async (v) => { vp = v; },
    waitForTimeout: async () => {},
    content: async () => "<html>x</html>",
    url: () => "https://made-up.example/",
    screenshot: async ({ quality }) => { calls.push({ w: vp.width, q: quality }); return Buffer.alloc(bytesFor(vp.width, quality), 1); },
  };
  const fn = new Function(`return (${BROWSER_PAGE_FUNCTION})`)();
  const out = await fn({ page, request: { userData: { lead_id: "x", home: true } } });
  return { out, calls };
};
const size = (out) => Buffer.from(out.screenshot, "base64").length;

describe("homepage picture shrinks until it fits", () => {
  test("a quiet page fits at the first step (1280 wide, no shrinking)", async () => {
    const { out, calls } = await run(() => 30_000);
    assert.equal(calls.length, 1); assert.equal(calls[0].w, 1280); assert.ok(size(out) <= LIMIT);
  });

  test("a busy page that is too big at 1280 wide at every quality shrinks the size first and then fits", async () => {
    const { out, calls } = await run((w, q) => Math.round(w * 90 * (0.4 + q / 100)));   // 1280: 100 KB even at q14; 1024 and below fit at some quality
    assert.ok(calls.some((c) => c.w === 1280) && calls.some((c) => c.w < 1280), "tried a smaller size");
    assert.ok(size(out) > 0 && size(out) <= LIMIT, `final picture ${size(out)} bytes`);
    assert.equal(out.screenshot_error, null);
    const firstSmaller = calls.findIndex((c) => c.w < 1280);
    assert.ok(calls.slice(0, firstSmaller).every((c) => c.w === 1280), "all 1280-wide steps come before any smaller size");
  });

  test("the smallest step is tried before giving up; only then is the picture over the limit (the runner then records 'too big')", async () => {
    const { out, calls } = await run(() => 500_000);
    assert.ok(calls.some((c) => c.w <= 640), "went down to the smallest size");
    assert.ok(size(out) > LIMIT);
  });
});
