// P2b (C3) on Neon dev, every transaction rolled back: the connector's sign-in (OAuth 2.1 with PKCE, lib/connector).
// Discovery (401 + WWW-Authenticate, protected resource and authorization server metadata, CIMD and DCR), the sign-in
// page with the master key (wrong key, the 5-in-15-minutes lock, redirects not on the list), the code (PKCE, used once,
// 5 minutes) and the tokens (refresh rotated on every use, 90 days from last use, revoke, 1-hour access, hashes only).
// The clock is set by the test. The network is refused. All data is made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { CLAUDE_CALLBACK, CLAUDE_CODE_CIMD, LOCAL, LOOPBACK, challengeOf, clock, ctxFor, masterKey, newVerifier, rpc, send, sha256, signIn } from "../equiv/connector-fixture.mjs";

let n, mod, loadError, realFetch;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  realFetch = globalThis.fetch;
  globalThis.fetch = async (input) => { throw new Error(`network refused in test: ${String(input?.url ?? input)}`); };
  delete process.env.ALCANCE_PUBLIC_URL;
  try { mod = await import("../../../netlify/functions/lib/connector/http.ts"); } catch (e) { loadError = e; }
});
after(() => { globalThis.fetch = realFetch; return n?.close(); });
const need = () => { if (loadError) throw new Error(`lib/connector did not load: ${loadError.message}`); };
const tx = (fn) => n.callWrite(async (t) => { need(); return fn(t); });
const timings = [];
const timed = async (label, p) => { const t0 = performance.now(); const r = await p; timings.push(`${label} ${Math.round(performance.now() - t0)} ms`); return r; };

describe("discovery", () => {
  test("/mcp without a token: 401 with WWW-Authenticate pointing at the protected resource metadata", () => tx(async (t) => {
    const ctx = ctxFor(t);
    const r = await rpc(mod, ctx, null, "tools/list");
    assert.equal(r.status, 401);
    assert.equal(r.headers.get("www-authenticate"), `Bearer resource_metadata="${LOCAL}/.well-known/oauth-protected-resource"`);
    const bad = await rpc(mod, ctx, "alc_at_made-up-not-a-token", "tools/list");
    assert.equal(bad.status, 401);
    assert.match(bad.headers.get("www-authenticate"), /^Bearer error="invalid_token", resource_metadata="http:\/\/localhost:8888\/\.well-known\/oauth-protected-resource"/);
  }));

  test("protected resource metadata (both paths): resource is the MCP URL exactly, one authorization server on the same origin", () => tx(async (t) => {
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      const r = await send(mod.oauthResponse, ctxFor(t), "GET", path);
      assert.equal(r.status, 200, path);
      assert.equal(r.json.resource, `${LOCAL}/mcp`);
      assert.deepEqual(r.json.authorization_servers, [LOCAL]);
      assert.deepEqual(r.json.bearer_methods_supported, ["header"]);
      assert.deepEqual(r.json.scopes_supported, ["alcance.connector", "offline_access"]);
    }
  }));

  test("authorization server metadata: S256, auth method none, CIMD, DCR, scopes", () => tx(async (t) => {
    const r = await send(mod.oauthResponse, ctxFor(t), "GET", "/.well-known/oauth-authorization-server");
    assert.equal(r.status, 200);
    const m = r.json;
    assert.equal(m.issuer, LOCAL);
    assert.equal(m.authorization_endpoint, `${LOCAL}/oauth/authorize`);
    assert.equal(m.token_endpoint, `${LOCAL}/oauth/token`);
    assert.equal(m.registration_endpoint, `${LOCAL}/oauth/register`);
    assert.deepEqual(m.code_challenge_methods_supported, ["S256"]);
    assert.ok(m.token_endpoint_auth_methods_supported.includes("none"));
    assert.equal(m.client_id_metadata_document_supported, true);
    assert.deepEqual(m.scopes_supported, ["alcance.connector", "offline_access"]);
    assert.deepEqual(m.response_types_supported, ["code"]);
    assert.deepEqual(m.grant_types_supported, ["authorization_code", "refresh_token"]);
  }));

  test("the base address: ALCANCE_PUBLIC_URL when set; the request origin only for localhost / 127.0.0.1; otherwise refused", () => tx(async (t) => {
    const other = await send(mod.oauthResponse, ctxFor(t), "GET", "/.well-known/oauth-protected-resource", { base: "https://made-up-host.example" });
    assert.equal(other.status, 500, "an outside origin is never trusted as the base");
    const loop = await send(mod.oauthResponse, ctxFor(t), "GET", "/.well-known/oauth-protected-resource", { base: "http://127.0.0.1:8888" });
    assert.equal(loop.json.resource, "http://127.0.0.1:8888/mcp");
    process.env.ALCANCE_PUBLIC_URL = "https://alcance.madeup.test/";
    try {
      const set = await send(mod.oauthResponse, ctxFor(t), "GET", "/.well-known/oauth-protected-resource", { base: "https://made-up-host.example" });
      assert.equal(set.json.resource, "https://alcance.madeup.test/mcp");
    } finally { delete process.env.ALCANCE_PUBLIC_URL; }
  }));

  test("DCR: registers a client with an allowed redirect; refuses one not on the list", () => tx(async (t) => {
    const ok = await send(mod.oauthResponse, ctxFor(t), "POST", "/oauth/register", { json: { client_name: "Made-up", redirect_uris: [CLAUDE_CALLBACK], token_endpoint_auth_method: "none" } });
    assert.equal(ok.status, 201);
    assert.ok(ok.json.client_id);
    assert.equal(ok.json.token_endpoint_auth_method, "none");
    const bad = await send(mod.oauthResponse, ctxFor(t), "POST", "/oauth/register", { json: { client_name: "Made-up", redirect_uris: ["https://made-up-evil.example/cb"] } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error, "invalid_redirect_uri");
  }));

  test("CIMD: Claude Code's client id document is fetched (claude.ai only) and its redirect must match; other hosts are never fetched", () => tx(async (t) => {
    const fetchCalls = [];
    const fetch = async (url) => {
      fetchCalls.push(String(url));
      if (String(url) !== CLAUDE_CODE_CIMD) throw new Error("unexpected fetch");
      return new Response(JSON.stringify({ client_id: CLAUDE_CODE_CIMD, client_name: "Claude Code", redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"], token_endpoint_auth_method: "none" }), { headers: { "content-type": "application/json" } });
    };
    const ctx = ctxFor(t, { fetch });
    const q = (client_id, redirect_uri) => `/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id, redirect_uri, code_challenge: challengeOf(newVerifier()), code_challenge_method: "S256", state: "s" })}`;
    const page = await send(mod.oauthResponse, ctx, "GET", q(CLAUDE_CODE_CIMD, "http://localhost:51234/callback"));
    assert.equal(page.status, 200, page.text.slice(0, 200));
    assert.match(page.text, /claude\.ai/, "the client id's host is shown");
    assert.match(page.text, /localhost/);
    const evil = await send(mod.oauthResponse, ctx, "GET", q("https://made-up-evil.example/client.json", "http://localhost:51234/callback"));
    assert.equal(evil.status, 400);
    assert.deepEqual(fetchCalls, [CLAUDE_CODE_CIMD], "only claude.ai is ever fetched");
  }));
});

describe("sign-in page", () => {
  test("shows the redirect host in large text, a loopback warning, the tool levels, a key field, Approve / Cancel; framing refused", () => tx(async (t) => {
    const key = await masterKey(t);
    const s = await signIn(mod, ctxFor(t), key);
    assert.equal(s.page.status, 200);
    assert.match(s.page.text, /Claude wants to connect to Alcance/);
    assert.match(s.page.text, /class="host"[^>]*>localhost</);
    assert.match(s.page.text, /loopback|this computer/i);
    for (const level of ["Read", "Safe changes", "Needs your approval"]) assert.match(s.page.text, new RegExp(level));
    assert.match(s.page.text, /type="password"/);
    assert.match(s.page.text, /Approve/); assert.match(s.page.text, /Cancel/);
    assert.match(s.page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    assert.equal(s.page.headers.get("cache-control"), "no-store");
  }));

  test("the right key: redirect back with a code and the state", () => tx(async (t) => {
    const key = await masterKey(t);
    const s = await timed("sign-in (authorize POST + token)", signIn(mod, ctxFor(t), key));
    assert.equal(s.post.status, 302);
    const loc = new URL(s.post.headers.get("location"));
    assert.equal(`${loc.origin}${loc.pathname}`, LOOPBACK);
    assert.equal(loc.searchParams.get("state"), "made-up-state");
    assert.ok(s.code);
    assert.equal(s.tok.status, 200);
    assert.equal(s.tok.json.token_type, "Bearer");
    assert.equal(s.tok.json.expires_in, 3600);
    assert.equal(s.tok.headers.get("cache-control"), "no-store");
  }));

  test("a wrong key is refused: no redirect, no code, nothing stored", () => tx(async (t) => {
    await masterKey(t);
    const [{ c: codesBefore }] = await t`select count(*)::int as c from oauth_codes`;
    const s = await signIn(mod, ctxFor(t), "ahq_wrong-made-up-key");
    assert.equal(s.post.status, 401);
    assert.equal(s.post.headers.get("location"), null);
    assert.equal(s.code, null);
    assert.equal((await t`select count(*)::int as c from oauth_codes`)[0].c, codesBefore, "no new code");
  }));

  test("an agent key is refused (master only)", () => tx(async (t) => {
    await t`insert into agents (id, name, sign_in_name, role, status, created_at, data) values ('p2b-agent', 'Made-up agent', 'made-up-agent', 'outreach', 'active', now(), '{}') on conflict do nothing`;
    const agentKey = "akey_made-up-agent-key-for-p2b-test";
    await t`insert into access_keys (id, key_hash, key_hint, kind, agent_id, scope) values ('p2b-agent-key', ${sha256(agentKey)}, 'test', 'agent', 'p2b-agent', 'send')`;
    const s = await signIn(mod, ctxFor(t), agentKey);
    assert.equal(s.post.status, 401);
    assert.equal(s.code, null);
  }));

  test("5 wrong keys in 15 minutes lock sign-in for 15 minutes (even the right key), with a History entry; after that it works", () => tx(async (t) => {
    const key = await masterKey(t);
    const clk = clock();
    const ctx = ctxFor(t, { clk });
    for (let i = 0; i < 5; i++) { const s = await signIn(mod, ctx, `ahq_wrong-${i}`); assert.equal(s.code, null); clk.minutes(1); }
    const locked = await signIn(mod, ctx, key);
    assert.equal(locked.post.status, 429, "locked: the right key is refused too");
    assert.equal(locked.code, null);
    assert.match(locked.post.text, /locked/i);
    const [h] = await t`select summary, details from activity where category = 'connector' and summary ilike '%locked%' order by created_at desc limit 1`;
    assert.ok(h, "History entry for the lock");
    assert.ok(!JSON.stringify(h).includes("wrong-"), "no key text in History");
    clk.minutes(13);
    assert.equal((await signIn(mod, ctx, key)).post.status, 429, "still locked 14 minutes after the 5th try");
    clk.minutes(2);
    const open = await signIn(mod, ctx, key);
    assert.equal(open.post.status, 302, "open again after 15 minutes");
  }));

  test("6 wrong keys 5 minutes apart do not lock (never 5 in 15 minutes)", () => tx(async (t) => {
    const key = await masterKey(t);
    const clk = clock();
    const ctx = ctxFor(t, { clk });
    for (let i = 0; i < 6; i++) { await signIn(mod, ctx, `ahq_wrong-${i}`); clk.minutes(5); }
    assert.equal((await signIn(mod, ctx, key)).post.status, 302);
  }));

  test("redirects not on the list are refused (shown as an error page, never redirected to)", () => tx(async (t) => {
    const key = await masterKey(t);
    const reg = await send(mod.oauthResponse, ctxFor(t), "POST", "/oauth/register", { json: { client_name: "Made-up", redirect_uris: [LOOPBACK] } });
    const id = reg.json.client_id;
    for (const bad of ["https://claude.ai.evil.example/api/mcp/auth_callback", "https://claude.ai/api/mcp/auth_callback/../x", "https://claude.ai/api/mcp/other",
      "http://localhost.evil.example/callback", "http://localhost:43117/callback/x", "http://evil@localhost:43117/callback", "https://localhost:43117/callback",
      "http://localhost:43117/callback?x=1", "http://[::1]:43117/callback", "javascript:alert(1)"]) {
      const params = { response_type: "code", client_id: id, redirect_uri: bad, code_challenge: challengeOf(newVerifier()), code_challenge_method: "S256", state: "s" };
      const g = await send(mod.oauthResponse, ctxFor(t), "GET", `/oauth/authorize?${new URLSearchParams(params)}`);
      assert.equal(g.status, 400, bad);
      assert.equal(g.headers.get("location"), null, bad);
      const p = await send(mod.oauthResponse, ctxFor(t), "POST", "/oauth/authorize", { form: { ...params, master_key: key, decision: "approve" } });
      assert.equal(p.status, 400, bad);
      assert.equal(p.headers.get("location"), null, bad);
    }
    // A redirect that is on our list but not registered for this client is refused too.
    const other = await send(mod.oauthResponse, ctxFor(t), "GET", `/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: id, redirect_uri: CLAUDE_CALLBACK, code_challenge: challengeOf(newVerifier()), code_challenge_method: "S256" })}`);
    assert.equal(other.status, 400);
  }));

  test("no PKCE, or plain PKCE, is refused", () => tx(async (t) => {
    const reg = await send(mod.oauthResponse, ctxFor(t), "POST", "/oauth/register", { json: { client_name: "Made-up", redirect_uris: [LOOPBACK] } });
    for (const extra of [{}, { code_challenge: "x".repeat(43), code_challenge_method: "plain" }]) {
      const g = await send(mod.oauthResponse, ctxFor(t), "GET", `/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: reg.json.client_id, redirect_uri: LOOPBACK, state: "s", ...extra })}`);
      assert.notEqual(g.status, 200);
      if (g.status === 302) assert.equal(new URL(g.headers.get("location")).searchParams.get("error"), "invalid_request");
    }
  }));

  test("Cancel goes back with error=access_denied and makes no code", () => tx(async (t) => {
    const key = await masterKey(t);
    const [{ c: codesBefore }] = await t`select count(*)::int as c from oauth_codes`;
    const reg = await send(mod.oauthResponse, ctxFor(t), "POST", "/oauth/register", { json: { client_name: "Made-up", redirect_uris: [LOOPBACK] } });
    const params = { response_type: "code", client_id: reg.json.client_id, redirect_uri: LOOPBACK, code_challenge: challengeOf(newVerifier()), code_challenge_method: "S256", state: "s" };
    const p = await send(mod.oauthResponse, ctxFor(t), "POST", "/oauth/authorize", { form: { ...params, master_key: key, decision: "cancel" } });
    assert.equal(p.status, 302);
    assert.equal(new URL(p.headers.get("location")).searchParams.get("error"), "access_denied");
    assert.equal((await t`select count(*)::int as c from oauth_codes`)[0].c, codesBefore, "no new code");
  }));
});

describe("the code", () => {
  const exchange = (ctx, s, over = {}) => send(mod.oauthResponse, ctx, "POST", "/oauth/token", { form: { grant_type: "authorization_code", code: s.code, redirect_uri: LOOPBACK, client_id: s.client_id, code_verifier: s.verifier, ...over } });
  // signIn exchanges the code itself; these tests stop before that by using the authorize step only.
  async function codeOnly(t, ctx) {
    const key = await masterKey(t);
    const reg = await send(mod.oauthResponse, ctx, "POST", "/oauth/register", { json: { client_name: "Made-up", redirect_uris: [LOOPBACK] } });
    const verifier = newVerifier();
    const params = { response_type: "code", client_id: reg.json.client_id, redirect_uri: LOOPBACK, code_challenge: challengeOf(verifier), code_challenge_method: "S256", state: "s" };
    const p = await send(mod.oauthResponse, ctx, "POST", "/oauth/authorize", { form: { ...params, master_key: key, decision: "approve" } });
    return { code: new URL(p.headers.get("location")).searchParams.get("code"), client_id: reg.json.client_id, verifier };
  }

  test("the wrong PKCE verifier is refused (invalid_grant)", () => tx(async (t) => {
    const ctx = ctxFor(t);
    const s = await codeOnly(t, ctx);
    const r = await exchange(ctx, s, { code_verifier: newVerifier() });
    assert.equal(r.status, 400);
    assert.equal(r.json.error, "invalid_grant");
  }));

  test("a code works once; using it again is refused and ends the session it made", () => tx(async (t) => {
    const ctx = ctxFor(t);
    const s = await codeOnly(t, ctx);
    const first = await exchange(ctx, s);
    assert.equal(first.status, 200);
    const again = await exchange(ctx, s);
    assert.equal(again.status, 400);
    assert.equal(again.json.error, "invalid_grant");
    assert.equal((await rpc(mod, ctx, first.json.access_token, "tools/list")).status, 401, "a replayed code revokes the tokens it gave");
  }));

  test("a code older than 5 minutes is refused", () => tx(async (t) => {
    const clk = clock();
    const ctx = ctxFor(t, { clk });
    const s = await codeOnly(t, ctx);
    clk.minutes(5); clk.add(1000);
    const r = await exchange(ctx, s);
    assert.equal(r.json.error, "invalid_grant");
  }));

  test("another client's id, or another redirect, is refused", () => tx(async (t) => {
    const ctx = ctxFor(t);
    const s = await codeOnly(t, ctx);
    assert.equal((await exchange(ctx, s, { client_id: "made-up-other-client" })).json.error, "invalid_grant");
    assert.equal((await exchange(ctx, s, { redirect_uri: "http://localhost:9999/callback" })).json.error, "invalid_grant");
  }));

  test("the token endpoint needs application/x-www-form-urlencoded", () => tx(async (t) => {
    const r = await send(mod.oauthResponse, ctxFor(t), "POST", "/oauth/token", { json: { grant_type: "refresh_token", refresh_token: "x" } });
    assert.ok([400, 415].includes(r.status));
  }));
});

describe("tokens", () => {
  const refresh = (ctx, s, token) => send(mod.oauthResponse, ctx, "POST", "/oauth/token", { form: { grant_type: "refresh_token", refresh_token: token, client_id: s.client_id } });

  test("the access token works; refresh rotates (new pair); the old refresh after 30 s → invalid_grant", () => tx(async (t) => {
    const clk = clock();
    const ctx = ctxFor(t, { clk });
    const s = await signIn(mod, ctx, await masterKey(t));
    assert.equal((await rpc(mod, ctx, s.access, "tools/list")).status, 200);
    const r = await timed("refresh", refresh(ctx, s, s.refresh));
    assert.equal(r.status, 200);
    assert.notEqual(r.json.refresh_token, s.refresh);
    assert.notEqual(r.json.access_token, s.access);
    clk.add(31_000);
    const old = await refresh(ctx, s, s.refresh);
    assert.equal(old.status, 400);
    assert.equal(old.json.error, "invalid_grant");
  }));

  test("using a rotated refresh token again after 30 s revokes the whole session (it may have leaked)", () => tx(async (t) => {
    const clk = clock();
    const ctx = ctxFor(t, { clk });
    const s = await signIn(mod, ctx, await masterKey(t));
    const r = await refresh(ctx, s, s.refresh);
    clk.add(31_000);
    await refresh(ctx, s, s.refresh); // replay, too late for the grace
    assert.equal((await rpc(mod, ctx, r.json.access_token, "tools/list")).status, 401);
    assert.equal((await refresh(ctx, s, r.json.refresh_token)).json.error, "invalid_grant");
  }));

  test("grace (Lakshmi, 29 Nov): a lost refresh answer asked again within 30 s gets the SAME new pair once, and both work", () => tx(async (t) => {
    const clk = clock();
    const ctx = ctxFor(t, { clk });
    const s = await signIn(mod, ctx, await masterKey(t));
    const r = await refresh(ctx, s, s.refresh);
    clk.add(20_000);
    const again = await refresh(ctx, s, s.refresh);
    assert.equal(again.status, 200, JSON.stringify(again.json).slice(0, 120));
    assert.equal(again.json.access_token, r.json.access_token, "the same access token");
    assert.equal(again.json.refresh_token, r.json.refresh_token, "the same refresh token");
    assert.ok(again.json.expires_in <= 3600 - 20 && again.json.expires_in > 3500, "the access token's remaining time");
    assert.equal((await rpc(mod, ctx, again.json.access_token, "tools/list")).status, 200);
    const next = await refresh(ctx, s, again.json.refresh_token);
    assert.equal(next.status, 200, "the new refresh still rotates");
    const [h] = await t`select summary from activity where category = 'connector' and summary ilike '%lost refresh%' order by created_at desc limit 1`;
    assert.ok(h, "History entry for the grace");
  }));

  test("grace: a second replay within 30 s is refused and revokes the session", () => tx(async (t) => {
    const clk = clock();
    const ctx = ctxFor(t, { clk });
    const s = await signIn(mod, ctx, await masterKey(t));
    const r = await refresh(ctx, s, s.refresh);
    clk.add(5_000);
    assert.equal((await refresh(ctx, s, s.refresh)).status, 200, "first replay: the same pair");
    clk.add(5_000);
    const twice = await refresh(ctx, s, s.refresh);
    assert.equal(twice.status, 400);
    assert.equal(twice.json.error, "invalid_grant");
    assert.equal((await rpc(mod, ctx, r.json.access_token, "tools/list")).status, 401, "session revoked");
  }));

  test("grace: a replay after the new refresh was already used is refused and revokes the session", () => tx(async (t) => {
    const clk = clock();
    const ctx = ctxFor(t, { clk });
    const s = await signIn(mod, ctx, await masterKey(t));
    const r = await refresh(ctx, s, s.refresh);
    const r2 = await refresh(ctx, s, r.json.refresh_token); // the client did get the answer and moved on
    assert.equal(r2.status, 200);
    clk.add(3_000);
    const late = await refresh(ctx, s, s.refresh);
    assert.equal(late.json.error, "invalid_grant");
    assert.equal((await rpc(mod, ctx, r2.json.access_token, "tools/list")).status, 401, "session revoked");
  }));

  test("grace: the kept pair is never readable from the table, and it is wiped once the 30 s are over", () => tx(async (t) => {
    const clk = clock();
    const ctx = ctxFor(t, { clk });
    const s = await signIn(mod, ctx, await masterKey(t));
    const r = await refresh(ctx, s, s.refresh);
    const rows = JSON.stringify(await t`select * from oauth_tokens`);
    for (const secret of [s.refresh, r.json.access_token, r.json.refresh_token]) assert.ok(!rows.includes(secret), "no token text, not even in the grace box");
    const [box] = await t`select grace_box from oauth_tokens where token_hash = ${sha256(s.refresh)}`;
    assert.ok(box.grace_box, "kept (encrypted) for the window");
    clk.add(31_000);
    await refresh(ctx, s, r.json.refresh_token); // any token call clears boxes past their window
    const [after] = await t`select grace_box from oauth_tokens where token_hash = ${sha256(s.refresh)}`;
    assert.equal(after.grace_box, null, "wiped after 30 s");
  }));

  test("a refresh used on day 89 keeps working (the 90 days start again); one unused for 90 days is refused", () => tx(async (t) => {
    const clk = clock();
    const ctx = ctxFor(t, { clk });
    const s = await signIn(mod, ctx, await masterKey(t));
    clk.days(89);
    const r89 = await refresh(ctx, s, s.refresh);
    assert.equal(r89.status, 200, "day 89");
    clk.days(89);
    const r178 = await refresh(ctx, s, r89.json.refresh_token);
    assert.equal(r178.status, 200, "89 days after the last use");
    clk.days(90); clk.add(1000);
    const dead = await refresh(ctx, s, r178.json.refresh_token);
    assert.equal(dead.status, 400);
    assert.equal(dead.json.error, "invalid_grant", "90 days unused");
  }));

  test("an access token is refused after 1 hour", () => tx(async (t) => {
    const clk = clock();
    const ctx = ctxFor(t, { clk });
    const s = await signIn(mod, ctx, await masterKey(t));
    clk.minutes(59);
    assert.equal((await rpc(mod, ctx, s.access, "tools/list")).status, 200);
    clk.minutes(2);
    assert.equal((await rpc(mod, ctx, s.access, "tools/list")).status, 401);
  }));

  test("revoke (one session or all): the access token → 401, the refresh → invalid_grant; the list never shows tokens", () => tx(async (t) => {
    const conn = await import("../../../netlify/functions/lib/connector/oauth.ts");
    const ctx = ctxFor(t);
    const a = await signIn(mod, ctx, await masterKey(t));
    const b = await signIn(mod, ctx, await masterKey(t));
    const list = await conn.listSessions(t);
    const mine = list.filter((x) => x.live);
    assert.ok(mine.length >= 2);
    const text = JSON.stringify(list);
    for (const tok of [a.access, a.refresh, b.access, b.refresh]) assert.ok(!text.includes(tok), "no token in the list");
    for (const f of ["client_name", "redirect_host", "created_at", "last_used_at"]) assert.ok(f in mine[0], f);
    const sa = (await t`select session_id from oauth_tokens where token_hash = ${sha256(a.access)}`)[0].session_id;
    await conn.revokeSessions(t, { session_id: sa });
    assert.equal((await rpc(mod, ctx, a.access, "tools/list")).status, 401);
    assert.equal((await rpc(mod, ctx, b.access, "tools/list")).status, 200, "only that one");
    await conn.revokeSessions(t, { all: true });
    assert.equal((await rpc(mod, ctx, b.access, "tools/list")).status, 401);
    assert.equal((await refresh(ctx, b, b.refresh)).json.error, "invalid_grant");
  }));

  test("tokens and codes are stored only as hashes", () => tx(async (t) => {
    const ctx = ctxFor(t);
    const s = await signIn(mod, ctx, await masterKey(t));
    const rows = JSON.stringify([...(await t`select * from oauth_tokens`), ...(await t`select * from oauth_codes`), ...(await t`select * from connector_sessions`)]);
    for (const secret of [s.access, s.refresh, s.code]) {
      assert.ok(!rows.includes(secret), "no token text in the tables");
      assert.ok(rows.includes(sha256(secret)), "its hash is");
    }
    const hist = JSON.stringify(await t`select summary, details from activity where category = 'connector'`);
    for (const secret of [s.access, s.refresh, s.code]) assert.ok(!hist.includes(secret), "no token in History");
  }));

  test("timings (dev, from here)", () => { console.log(`timings: ${timings.join("; ")}`); });
});

describe("connector.sessions.* (V8 backend)", () => {
  test("master only: an agent key of any scope is refused", async () => {
    need();
    const access = await import("../../../netlify/functions/lib/sql/access.ts");
    for (const scope of ["read", "drafts", "send"]) {
      for (const action of ["connector.sessions.list", "connector.sessions.revoke"]) {
        const no = access.scopeRefusal({ kind: "agent", agent_id: "a", sign_in_name: "a", scope }, action, {});
        assert.equal(no?.status, 403, `${scope} ${action}`);
      }
    }
    assert.equal(access.actionClass("connector.sessions.list"), "master");
  });
});

describe("connector.sessions.* through the real handler on dev (DATA_BACKEND=sql)", { skip: !(await import("node:fs")).existsSync((await import("node:path")).join((await import("node:os")).homedir(), "agent-hq-backups", "p1-2026-11-26", "manifest.json")) && "P1 export folder not found" }, () => {
  test("list answers from dev (no tokens in it); revoke of an unknown session is 404 and touches nothing", async () => {
    const { join } = await import("node:path");
    const { homedir } = await import("node:os");
    const { openOld } = await import("../equiv/old-path.mjs");
    const { localVar } = await import("../env.mjs");
    process.env.DATA_BACKEND = "sql";
    process.env.DATABASE_URL = localVar("DEV_DATABASE_URL");
    try {
      const h = await openOld(join(homedir(), "agent-hq-backups", "p1-2026-11-26"), { allowDb: true });
      const list = await h.call("connector.sessions.list", {});
      assert.equal(list.status, 200, JSON.stringify(list.body).slice(0, 120));
      assert.ok(Array.isArray(list.body.data.sessions));
      assert.ok(!/alc_(at|rt|code)_/.test(JSON.stringify(list.body)), "no token text");
      const rev = await h.call("connector.sessions.revoke", { session_id: "cs_made-up-not-a-session" });
      assert.equal(rev.status, 404);
    } finally { delete process.env.DATA_BACKEND; delete process.env.DATABASE_URL; }
  });
});

describe("sign-in page for claude.ai", () => {
  test("shows claude.ai in large text and warns that a link someone sent would connect their Claude", () => tx(async (t) => {
    const reg = await send(mod.oauthResponse, ctxFor(t), "POST", "/oauth/register", { json: { client_name: "Made-up", redirect_uris: [CLAUDE_CALLBACK] } });
    const g = await send(mod.oauthResponse, ctxFor(t), "GET", `/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: reg.json.client_id, redirect_uri: CLAUDE_CALLBACK, code_challenge: challengeOf(newVerifier()), code_challenge_method: "S256", state: "s" })}`);
    assert.equal(g.status, 200);
    assert.match(g.text, /class="host"[^>]*>claude\.ai</);
    assert.match(g.text, /If someone sent you this link, press Cancel/);
    assert.match(g.headers.get("content-security-policy"), /form-action 'self' https:\/\/claude\.ai;/, "the form may go on to claude.ai only");
  }));
});
