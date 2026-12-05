// P3 run K: the lost-master-key recovery in p3-reports/lost-master-key.md. The one statement the guide has Lakshmi run in the Neon
// console is run here inside a rolled-back transaction on a temporary copy (the real dev key is never cleared); then the app's own
// auth.bootstrap offers a fresh key. Other keys (tools) are untouched. All keys are random per run.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";

let n, ac;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  ac = await import("../../../netlify/functions/lib/sql/access.ts");
});
after(() => n?.close());

let i = 0;
const deps = () => ({ newId: () => `rkl-id-${++i}`, newSecret: () => `rklsecret${String(++i).padStart(24, "0")}` });
const MASTER = { kind: "master", scope: "full" };
const GUIDE_SQL = (tx) => tx`update access_keys set revoked_at = now() where kind = 'master' and revoked_at is null`; // keep identical to the guide

test("master key lost: the guide's statement, then auth.bootstrap offers a fresh key; the lost key and nothing else stops working", async () => {
  await n.callWrite(async (tx) => {
    await tx`delete from access_keys`;
    const { api_key: lost } = await ac.runAccessAction(tx, "auth.bootstrap", {}, null, deps());
    const tool = await ac.runAccessAction(tx, "agent.register", { name: "Made-up tool", scope: "read" }, MASTER, deps());
    await assert.rejects(ac.runAccessAction(tx, "auth.bootstrap", {}, null, deps()), (e) => e.status === 403 && e.code === "signin_required", "while a master key lives, bootstrap is refused");

    await GUIDE_SQL(tx);

    assert.equal(await ac.identify(tx, lost), null, "the lost key no longer works");
    assert.equal((await ac.identify(tx, tool.api_key))?.kind, "agent", "a tool's key is untouched");
    const { api_key: fresh } = await ac.runAccessAction(tx, "auth.bootstrap", {}, null, deps());
    assert.notEqual(fresh, lost);
    assert.deepEqual(await ac.identify(tx, fresh), MASTER, "the fresh key is the master key");
    await assert.rejects(ac.runAccessAction(tx, "auth.bootstrap", {}, null, deps()), (e) => e.status === 403, "offered once only");
    const [c] = await tx`select count(*)::int as n from access_keys where kind = 'master' and revoked_at is null`;
    assert.equal(c.n, 1);
  });
});
