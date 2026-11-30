// P3 run G: the first-run key race (P2b decision 2). Screens must not fire calls before the key is saved,
// and must not show errors while the "paste your key" step is open. No network: fetch is a fake.
import test from "node:test";
import assert from "node:assert/strict";

const SIGNIN = "shiftforge:signin-required";
const REFUSED = "Invalid or missing X-API-Key";
let n = 0;

/** A fresh copy of src/lib/api.ts with its own fake browser. `server(body, headers)` answers each request. */
async function setup({ stored = null, server }) {
  const store = new Map(stored ? [["agent_hq_api_key", stored]] : []);
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const events = [];
  globalThis.window = new EventTarget();
  globalThis.window.addEventListener(SIGNIN, () => events.push(SIGNIN));
  const requests = [];
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : {};
    const key = init.headers?.["X-API-Key"] ?? null;
    requests.push({ url, action: body.action ?? body.task, key });
    const { status = 200, json, text } = await server(body, key);
    return { status, ok: status < 400, text: async () => text ?? JSON.stringify(json) };
  };
  const api = await import(`../../../src/lib/api.ts?copy=${++n}`);
  return { api, requests, events, store };
}

/** A workspace that already has the master key "good". */
const claimed = (body, key) => {
  if (body.action === "auth.bootstrap") return { status: 403, json: { ok: false, code: "signin_required", error: "already set up" } };
  if (key !== "good") return { status: 401, json: { ok: false, error: REFUSED } };
  if (body.task) return { status: 202, text: "" };
  return { json: { ok: true, data: { did: body.action } } };
};

const settle = () => new Promise((r) => setTimeout(r, 20));
/** Records whether a promise has finished, without waiting for it. */
function watch(p) {
  const s = { state: "waiting", value: undefined };
  p.then((v) => { s.state = "done"; s.value = v; }, (e) => { s.state = "failed"; s.value = e; });
  return s;
}

test("a new browser on a claimed workspace: no screen call is sent and none fails while the key step is open", async () => {
  const { api, requests, events } = await setup({ server: claimed });
  const calls = ["followups.list", "activity.list", "config.status"].map((a) => watch(api.call(a)));
  await settle();
  assert.deepEqual(requests.map((r) => r.action), ["auth.bootstrap"], "only the one setup request leaves the browser");
  assert.deepEqual(calls.map((c) => c.state), ["waiting", "waiting", "waiting"]);
  assert.equal(events.length, 1, "the key step is asked for once");
  assert.equal(api.signInNeeded(), true, "a screen that mounts late can still see the step is needed");

  const late = watch(api.call("outreach.campaign.list"));
  await settle();
  assert.equal(requests.length, 1, "a call made while the step is open is held too");
  assert.equal(late.state, "waiting");

  api.acceptKey("good");
  await settle();
  assert.deepEqual([...calls, late].map((c) => c.state), ["done", "done", "done", "done"]);
  assert.deepEqual(requests.slice(1).map((r) => r.key), ["good", "good", "good", "good"]);
  assert.equal(api.signInNeeded(), false);
});

test("first run: the calls wait for the new key and are sent with it", async () => {
  let release;
  const gate = new Promise((r) => (release = r));
  const { api, requests, store } = await setup({
    server: async (body) => {
      if (body.action === "auth.bootstrap") { await gate; return { json: { ok: true, data: { api_key: "fresh" } } }; }
      return { json: { ok: true, data: {} } };
    },
  });
  const calls = [watch(api.call("followups.list")), watch(api.call("activity.list"))];
  await settle();
  assert.equal(requests.length, 1, "nothing else leaves before the key is saved");
  release();
  await settle();
  assert.equal(store.get("agent_hq_api_key"), "fresh");
  assert.deepEqual(requests.slice(1).map((r) => r.key), ["fresh", "fresh"]);
  assert.deepEqual(calls.map((c) => c.state), ["done", "done"]);
});

test("setup that cannot reach the server is an error, not the key step, and nothing goes out without a key", async () => {
  const { api, requests, events } = await setup({ server: async () => ({ status: 503, json: { ok: false, error: "database unreachable" } }) });
  await assert.rejects(() => api.call("followups.list"), /database unreachable/);
  assert.deepEqual(requests.map((r) => r.action), ["auth.bootstrap"]);
  assert.equal(events.length, 0);
  assert.equal(api.signInNeeded(), false);
});

test("a saved key that no longer works: held without an error, then sent again with the new key", async () => {
  const { api, requests, events } = await setup({ stored: "old", server: claimed });
  const c = watch(api.call("followups.list"));
  await settle();
  assert.equal(c.state, "waiting");
  assert.equal(events.length, 1);
  const next = watch(api.call("activity.list"));
  await settle();
  assert.equal(requests.length, 1, "the refused key is not sent again while the step is open");
  api.acceptKey("good");
  await settle();
  assert.deepEqual([c.state, next.state], ["done", "done"]);
  assert.deepEqual(c.value, { did: "followups.list" });
});

test("a wrong pasted key is refused: not saved, and the held calls stay held", async () => {
  const { api, requests, store } = await setup({ server: claimed });
  const c = watch(api.call("followups.list"));
  await settle();
  assert.equal(await api.verifyKey("wrong"), false);
  assert.equal(store.has("agent_hq_api_key"), false);
  await settle();
  assert.equal(c.state, "waiting");
  assert.deepEqual(requests.map((r) => r.action), ["auth.bootstrap", "config.status"]);
  assert.equal(await api.verifyKey("good"), true);
  assert.equal(store.has("agent_hq_api_key"), false, "checking does not save by itself");
});

test("background tasks wait for the key too", async () => {
  const { api, requests } = await setup({ server: claimed });
  const c = watch(api.callBackground("draft", {}));
  await settle();
  assert.deepEqual(requests.map((r) => r.action), ["auth.bootstrap"]);
  assert.equal(c.state, "waiting");
  api.acceptKey("good");
  await settle();
  assert.equal(c.state, "done");
  assert.equal(requests.at(-1).key, "good");
});

test("another 401 (not the app key) is still shown to the screen", async () => {
  const { api, events } = await setup({ stored: "good", server: async () => ({ status: 401, json: { ok: false, error: "AgentMail refused the key" } }) });
  await assert.rejects(() => api.call("config.test"), /AgentMail refused/);
  assert.equal(events.length, 0);
});
