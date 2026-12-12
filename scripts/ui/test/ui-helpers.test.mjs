// P3 run G: the pure helpers behind the shared UI set (src/lib/ui.ts). No browser, no network.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { statusTone, debounce, makeLatest } from "../../../src/lib/ui.ts";

const TONES = { ready: "tag-ok", attention: "tag-warn", blocked: "tag-bad", info: "tag-info", neutral: "tag-neutral" };

test("statusTone gives each status its tag class", () => {
  for (const [status, tone] of Object.entries(TONES)) assert.equal(statusTone(status), `tag ${tone}`, status);
});

test("statusTone shows an unknown status as neutral, never as ready", () => {
  for (const status of ["", "done", "toString", "__proto__", undefined]) assert.equal(statusTone(status), "tag tag-neutral", String(status));
});

test("every class statusTone returns exists in src/app.css", () => {
  const css = readFileSync(new URL("../../../src/app.css", import.meta.url), "utf8");
  for (const status of Object.keys(TONES)) {
    for (const cls of statusTone(status).split(" ")) assert.match(css, new RegExp(`\\.${cls}\\s*\\{`), cls);
  }
});

test("debounce runs once, after the quiet time, with the last arguments", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const run = debounce((a, b) => calls.push([a, b]), 300);
  run("r", 1);
  t.mock.timers.tick(200);
  run("ro", 2);
  t.mock.timers.tick(299);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  assert.deepEqual(calls, [["ro", 2]]);
  t.mock.timers.tick(1000);
  assert.equal(calls.length, 1);
});

test("debounce.cancel drops the waiting call, and the function still works afterwards", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const run = debounce((q) => calls.push(q), 300);
  run.cancel(); // nothing waiting: harmless
  run("old");
  run.cancel();
  t.mock.timers.tick(1000);
  assert.deepEqual(calls, []);
  run("new");
  t.mock.timers.tick(300);
  assert.deepEqual(calls, ["new"]);
});

test("makeLatest: only the newest request is current", () => {
  const next = makeLatest();
  const first = next();
  assert.equal(first(), true);
  const second = next();
  assert.equal(first(), false);
  assert.equal(second(), true);
  assert.equal(second(), true, "asking twice does not use it up");
});

test("makeLatest: a slow old search answer cannot replace a newer one", async () => {
  const next = makeLatest();
  let shown = null;
  const answers = {};
  const search = async (query) => {
    const isLatest = next();
    const answer = await new Promise((resolve) => { answers[query] = resolve; });
    if (isLatest()) shown = answer;
  };
  const old = search("pl");
  const fresh = search("plumb");
  answers.plumb("results for plumb");
  await fresh;
  answers.pl("results for pl");
  await old;
  assert.equal(shown, "results for plumb");
});

test("two guards do not cancel each other", () => {
  const a = makeLatest();
  const b = makeLatest();
  const fromA = a();
  b();
  assert.equal(fromA(), true);
});
