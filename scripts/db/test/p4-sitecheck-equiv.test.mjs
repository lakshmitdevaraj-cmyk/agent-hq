// P4 part C1: the runner's copy of the website check (lib/sitecheckrun.ts) gives the same answers as command.ts's own
// checkLeadSite / noWebsiteFields / pickBestEmail on made-up sites (old-vs-new on fixtures). Fetch answers only made-up hosts.
// Skipped without the P1 export folder (the old path is built from it).
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import "../equiv/ts-ext.mjs";
import { compare, describe as describeDiff } from "../equiv/compare.mjs";

const EXPORT = join(homedir(), "agent-hq-backups", "p1-2026-11-26");
const skip = !existsSync(join(EXPORT, "manifest.json")) && "P1 export folder not found";
import https from "node:https";
import { EventEmitter } from "node:events";
import { LEADS, routes } from "./p4-sites.mjs";

describe("runner site check vs command.ts, same fixtures", { skip }, () => {
  let priv, mine, loadError;
  before(async () => {
    const { openPrivates } = await import("../equiv/old-path.mjs");
    priv = await openPrivates(["checkLeadSite", "noWebsiteFields", "pickBestEmail"], { exportDir: EXPORT, fetchRoutes: routes });


    try { mine = await import("../../../netlify/functions/lib/sitecheckrun.ts"); } catch (e) { loadError = e; }
  });
  after(() => {});
  const need = () => { if (loadError) throw new Error(`lib/sitecheckrun.ts did not load: ${loadError.message}`); };
  const same = (label, a, b) => { const r = compare(a, b); console.log(`${label}: ${describeDiff(r, 4)}`); assert.ok(r.same, `${label}\n${describeDiff(r)}`); };

  for (const lead of LEADS.filter((l) => l.website)) {
    test(`checkLeadSite: ${lead.name}`, async () => {
      need();
      priv.setRoutes(routes);
      // A site that does not load runs the certificate probe, a real https request the old-path harness refuses. That branch
      // is compared by its source text in the next test; here only the new side runs it.
      if (lead.id === "l2") {
        https.request = () => Object.assign(new EventEmitter(), { end() { queueMicrotask(() => this.emit("error", new Error("no network in test"))); }, destroy() {} });   // no real probe
        const n = await mine.checkLeadSite(lead);
        assert.equal(n.fetched, 0); assert.match(n.fields.site_check.error, /did not load/); assert.equal(n.fields.site_check.needs_browser, true);
        return;
      }
      const o = await priv.checkLeadSite(lead);
      const n = await mine.checkLeadSite(lead);
      same(lead.name, o, n);
      if (lead.id === "l1") { assert.ok(o.emails.includes("info@alpha.alcance-test.invalid")); assert.ok(o.fetched >= 2); }
      if (lead.id === "l2") assert.equal(o.fetched, 0, "beta does not load");
    });
  }
  test("the branch for a site that does not load, and the certificate probe, are the same source text as in command.ts", async () => {
    const { readFileSync } = await import("node:fs");
    const a = readFileSync(new URL("../../../netlify/functions/command.ts", import.meta.url), "utf8");
    const b = readFileSync(new URL("../../../netlify/functions/lib/sitecheckrun.ts", import.meta.url), "utf8");
    const grab = (src, from, to) => { const i = src.indexOf(from); assert.ok(i >= 0, from); return src.slice(i, src.indexOf(to, i)).replace(/\s+/g, " ").replace(/ export $/, "").trim(); };
    assert.equal(grab(b, "function tlsProblem", "async function checkLeadSite"), grab(a, "function tlsProblem", "async function checkLeadSite"));
    assert.equal(grab(b, "if (pages.length === 0) {", "const res = await analyzeSite"), grab(a, "if (pages.length === 0) {", "const res = await analyzeSite"));
  });

  test("noWebsiteFields and pickBestEmail", () => {
    need();
    same("no website", priv.noWebsiteFields(LEADS[3], "2031-01-01T00:00:00.000Z"), mine.noWebsiteFields(LEADS[3], "2031-01-01T00:00:00.000Z"));
    for (const list of [[], ["a@x.test"], ["z@x.test", "info@x.test"], ["sales@x.test", "hello@x.test"]]) assert.equal(mine.pickBestEmail(list), priv.pickBestEmail(list));
  });
});
