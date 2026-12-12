// P2b (C3), no database: the connector's runner tries again only when the connection never opened (nothing ran), and a
// database that can't be reached answers 503 "try again" (an HTML page or JSON), never a crash page with a stack trace.
import { test } from "node:test";
import assert from "node:assert/strict";
import "../equiv/ts-ext.mjs";

const db = await import("../../../netlify/functions/lib/connector/db.ts");
const boom = (code, message = code) => Object.assign(new Error(message), { code });

test("retrying: a connect timeout or DNS failure is tried again; then it answers", async () => {
  let n = 0;
  const run = db.retrying(async (fn) => { if (++n < 3) throw boom(n === 1 ? "CONNECT_TIMEOUT" : "ECONNREFUSED", n === 1 ? "write CONNECT_TIMEOUT made-up.neon.tech:5432" : "queryA ECONNREFUSED made-up.neon.tech"); return fn("q"); }, { pauseMs: 1 });
  assert.equal(await run(async (q) => `ok ${q}`), "ok q");
  assert.equal(n, 3);
});

test("retrying: any other error (a statement may have run) is never tried again", async () => {
  let n = 0;
  const run = db.retrying(async () => { n++; throw boom("23505", "duplicate key"); }, { pauseMs: 1 });
  await assert.rejects(run(async () => 1), /duplicate key/);
  assert.equal(n, 1);
  let m = 0;
  const reset = db.retrying(async () => { m++; throw boom("ECONNRESET"); }, { pauseMs: 1 });
  await assert.rejects(reset(async () => 1));
  assert.equal(m, 1, "a reset mid-transaction is not retried");
});

test("retrying gives up after 3 tries and passes the error on", async () => {
  let n = 0;
  const run = db.retrying(async () => { n++; throw boom("CONNECT_TIMEOUT"); }, { pauseMs: 1 });
  await assert.rejects(run(async () => 1), (e) => e.code === "CONNECT_TIMEOUT");
  assert.equal(n, 3);
});

test("guarded: an unreachable database is a 503 page (sign-in form) or JSON (token), with no host, stack or message", async () => {
  const h = db.guarded(async () => { throw boom("CONNECT_TIMEOUT", "write CONNECT_TIMEOUT ep-made-up-pooler.neon.tech:5432"); });
  const page = await h(new Request("http://localhost:8888/oauth/authorize", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "a=1" }));
  assert.equal(page.status, 503);
  const html = await page.text();
  assert.match(html, /Try again in a minute/);
  assert.ok(!/neon|CONNECT_TIMEOUT|at |stack/i.test(html));
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  const api = await h(new Request("http://localhost:8888/oauth/token", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
  assert.equal(api.status, 503);
  assert.equal((await api.json()).error, "temporarily_unavailable");
});

test("guarded: any other error is a plain 500 with nothing from the error in it", async () => {
  const h = db.guarded(async () => { throw new Error("secret-looking made-up detail"); });
  const r = await h(new Request("http://localhost:8888/mcp", { method: "POST", body: "{}" }));
  assert.equal(r.status, 500);
  assert.ok(!(await r.text()).includes("secret-looking"));
});
