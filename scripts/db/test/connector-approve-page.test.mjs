// P2b follow-up (Lakshmi's decision 1a, 29 Nov), no database: the approve page never sends a key by itself. Its own
// script is run against a small fake page (elements, localStorage, fetch): on load nothing is sent, even with a key
// saved in the browser; pressing "Show the request" sends one key once (the typed key wins over the saved one); a
// refused key is not tried again by itself. (Opening the page in a browser with an old saved key used to count as a
// wrong try every time, towards the 15-minute lock.)
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import "../equiv/ts-ext.mjs";

const { approvePage } = await import("../../../netlify/functions/lib/connector/pages.ts");

function el(id) {
  return { id, value: "", textContent: "", className: "", hidden: false, onclick: null, children: [], appendChild(c) { this.children.push(c); return c; } };
}
/** Runs the page's script on a fake page. `answers`: what each fetch returns, in order. */
function run({ saved = null, answers = [] } = {}) {
  const html = approvePage("made-up-request-id").html;
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)[1];
  const els = new Map(["k", "load", "msg", "list", "act", "ok", "no", "ask", "saved"].map((id) => [id, el(id)]));
  const calls = [];
  const queue = [...answers];
  const ctx = {
    document: { getElementById: (id) => els.get(id) ?? (els.set(id, el(id)), els.get(id)), createElement: (t) => el(t) },
    localStorage: { getItem: (k) => (k === "agent_hq_api_key" ? saved : null) },
    fetch: async (url, init) => {
      calls.push({ url, key: init?.headers?.["x-api-key"] ?? null });
      const a = queue.shift() ?? { status: 401, body: { error: "That is not your master key." } };
      return { ok: a.status === 200, status: a.status, json: async () => a.body };
    },
    encodeURIComponent,
    JSON,
    String,
    Promise,
  };
  vm.runInNewContext(script, ctx);
  return { els, calls, click: async (id) => { await els.get(id).onclick(); await new Promise((r) => setImmediate(r)); } };
}
const VIEW = { status: 200, body: { id: "made-up-request-id", kind: "send_plan", status: "pending", expires_at: "2026-11-30T00:00:00Z", items: [{ email_id: "e1", business: "Made-up Plumbing", step: 1, subject: "s", to_email: "owner@made-up.test" }] } };

test("on load: nothing is sent, even with a key saved in this browser; the page says the saved key will be used on the button", async () => {
  const p = run({ saved: "ahq_made-up-saved-key" });
  await new Promise((r) => setImmediate(r));
  assert.equal(p.calls.length, 0, "no request on load");
  assert.match(p.els.get("saved").textContent, /saved in this browser/);
});

test("pressing the button with only a saved key: it is sent once, in the X-API-Key header", async () => {
  const p = run({ saved: "ahq_made-up-saved-key", answers: [VIEW] });
  await p.click("load");
  assert.equal(p.calls.length, 1);
  assert.match(p.calls[0].url, /\/approve\/made-up-request-id\/view$/);
  assert.equal(p.calls[0].key, "ahq_made-up-saved-key");
  assert.equal(p.els.get("act").hidden, false, "Approve shown for a pending request");
});

test("a typed key wins over the saved one", async () => {
  const p = run({ saved: "ahq_made-up-old-key", answers: [VIEW] });
  p.els.get("k").value = "ahq_made-up-typed-key";
  await p.click("load");
  assert.equal(p.calls[0].key, "ahq_made-up-typed-key");
});

test("a refused key is not tried again by itself; the next press needs a typed key", async () => {
  const p = run({ saved: "ahq_made-up-old-key" });
  await p.click("load");
  assert.equal(p.calls.length, 1);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(p.calls.length, 1, "no retry on its own");
  await p.click("load"); // still nothing typed: the refused saved key is not sent again
  assert.equal(p.calls.length, 1, "the refused saved key is not sent again");
  assert.match(p.els.get("msg").textContent, /Type your master key|not your master key/);
});

test("with no saved key and nothing typed, pressing the button sends nothing", async () => {
  const p = run({});
  await p.click("load");
  assert.equal(p.calls.length, 0);
  assert.match(p.els.get("msg").textContent, /Type your master key/);
});
