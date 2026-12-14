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
import { execFileSync } from "node:child_process";
import { LEADS, routes } from "./p4-sites.mjs";
// The reference is command.ts as it was BEFORE P4 merged the copy into lib/sitecheckrun.ts (its own private functions).
const REFERENCE = "5e0fadf";
// lib/socialseq.ts no longer exports the old social prompt (11 Dec); the old file only names it in an import, which is dropped here.
const referenceText = () => execFileSync("git", ["show", `${REFERENCE}:netlify/functions/command.ts`], { encoding: "utf8", maxBuffer: 20_000_000 }).replace(/\bSOCIAL_SEQ_SYSTEM_PROMPT,\s*|,\s*SOCIAL_SEQ_SYSTEM_PROMPT\b/, "");

describe("runner site check vs command.ts, same fixtures", { skip }, () => {
  let priv, mine, loadError;
  before(async () => {
    const { openPrivates } = await import("../equiv/old-path.mjs");
    priv = await openPrivates(["checkLeadSite", "noWebsiteFields", "pickBestEmail"], { exportDir: EXPORT, fetchRoutes: routes, sourceText: referenceText() });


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
    const a = referenceText();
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

// After the merge, enrich_one (command.ts's checkLeadSite, now a thin wrapper over lib/sitecheckrun.ts) produces the F32 facts too.
describe("enrich_one produces the F32 facts (command.ts now uses the shared site check)", { skip }, () => {
  test("a made-up site with 7 locations, a live answering service and an agency footer gets the three facts and the flags", async () => {
    const { openPrivates } = await import("../equiv/old-path.mjs");
    const facts = async (url) => {
      const u = new URL(url);
      return u.hostname === "facts.alcance-test.invalid"
        ? new Response(`<html><head><title>Made-up Facts Plumbing</title></head><body><p>Visit any of our 7 locations. Our live answering service picks up every call.</p><footer>Website powered by Scorpion</footer></body></html>`, { status: 200, headers: { "content-type": "text/html" } })
        : undefined;
    };
    const cur = await openPrivates(["checkLeadSite"], { exportDir: EXPORT, fetchRoutes: facts });
    const lead = { id: "lf", name: "Made-up Facts Plumbing", website: "https://facts.alcance-test.invalid", category: "Plumber", address: "1 Main St, Madeupville, TX 75001", reviews_count: 20 };
    const r = await cur.checkLeadSite(lead);
    const sc = r.fields.site_check;
    assert.equal(sc.locations_count, 7);
    assert.match(sc.answering_service, /answering/);
    assert.equal(sc.template_builder, "Scorpion");
    const { leadFlags } = await import("../../../netlify/functions/lib/sql/fitflags.ts");
    const codes = leadFlags({ ...lead, site_check: sc }).map((f) => f.code);
    assert.ok(codes.includes("too_big") && codes.includes("template_site"), codes.join());
  });
});
