// P4 part A: two runners starting at the same moment never get the same job. COMMITS rows (kind zz_race_<random>), removes them
// in `finally`; listed in groups.json "serial". Two separate connections, each claiming in its own transaction.
import { test } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { randomBytes } from "node:crypto";
import "../equiv/ts-ext.mjs";
import { localVar } from "../env.mjs";
import { clientOptions } from "../../../netlify/functions/lib/db/client.ts";
import { claim, enqueue } from "../../../netlify/functions/lib/sql/runnerjobs.ts";

test("two runners claim at once: different jobs, and with one job only one gets it", async () => {
  const url = localVar("DEV_DATABASE_URL");
  const kind = `zz_race_${randomBytes(4).toString("hex")}`;
  const a = postgres(url, { ...clientOptions(), max: 1, connect_timeout: 30 });
  const b = postgres(url, { ...clientOptions(), max: 1, connect_timeout: 30 });
  try {
    await enqueue(a, { kind, payload: { n: 1 } });
    await enqueue(a, { kind, payload: { n: 2 } });
    const two = await Promise.all([a.begin((tx) => claim(tx, { by: "mac", kinds: [kind] })), b.begin((tx) => claim(tx, { by: "github", kinds: [kind] }))]);
    assert.ok(two[0] && two[1], "both got a job");
    assert.notEqual(two[0].id, two[1].id);
    await a`delete from runner_jobs where kind = ${kind}`;
    await enqueue(a, { kind, payload: { n: 3 } });
    const one = await Promise.all([a.begin((tx) => claim(tx, { by: "mac", kinds: [kind] })), b.begin((tx) => claim(tx, { by: "instabox", kinds: [kind] }))]);
    assert.equal(one.filter(Boolean).length, 1, "exactly one runner got the single job");
  } finally {
    await a`delete from runner_jobs where kind = ${kind}`;
    await a.end(); await b.end();
  }
});
