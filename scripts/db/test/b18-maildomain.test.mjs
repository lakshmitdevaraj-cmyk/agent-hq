// Batch 18 Dec, item 15: does the email's domain receive mail? Pure (the DNS answers are faked: no network, no database).
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";

let md, outreach, rules;
before(async () => {
  await import("../equiv/ts-ext.mjs");
  md = await import("../../../netlify/functions/lib/maildomain.ts");
  outreach = await import("../../../netlify/functions/lib/outreach.ts");
  rules = await import("../../../netlify/functions/lib/sql/leadrules.ts");
});
const err = (code) => Object.assign(new Error(code), { code });
const dns = ({ mx, a, aaaa }) => ({
  resolveMx: async () => { if (mx instanceof Error) throw mx; return mx; },
  resolve4: async () => { if (a instanceof Error) throw a; return a; },
  resolve6: async () => { if (aaaa instanceof Error) throw aaaa; return aaaa; },
});

describe("item 15: the domain check", () => {
  const cases = [
    ["has mail records", { mx: [{ exchange: "mx.made-up.test", priority: 1 }] }, "ok"],
    ["no mail record but an address", { mx: err("ENODATA"), a: ["192.0.2.1"], aaaa: err("ENODATA") }, "ok"],
    ["does not exist", { mx: err("ENOTFOUND"), a: err("ENOTFOUND"), aaaa: err("ENOTFOUND") }, "dead"],
    ["no mail and no address record", { mx: err("ENODATA"), a: err("ENODATA"), aaaa: err("ENODATA") }, "dead"],
    ["a null MX (refuses all mail)", { mx: [{ exchange: "", priority: 0 }] }, "dead"],
    ["timeout", { mx: err("ETIMEOUT") }, "unknown"],
    ["server failure on the address lookup", { mx: err("ENODATA"), a: err("ESERVFAIL"), aaaa: err("ENODATA") }, "unknown"],
  ];
  for (const [name, answers, want] of cases) test(name, async () => assert.deepEqual(await md.mailDomain("Owner@Made-Up.test", dns(answers)), { domain: "made-up.test", result: want }));
  test("not an address", async () => assert.equal(await md.mailDomain("nobody", dns({})), null));

  const lead = (email, result = "dead", domain = "gone.test") => ({ name: "Made-up Plumbing", email, website: "https://other-domain.test", site_check: { mail_domain: { domain, result } } });
  test("a dead domain stops new drafts; a changed address or a different website domain does not", () => {
    assert.equal(outreach.leadSkipReason(lead("a@gone.test"), null)?.code, "dead_domain");
    assert.match(outreach.leadSkipReason(lead("a@gone.test"), null).message, /Domain doesn't receive email/);
    assert.equal(outreach.leadSkipReason(lead("a@new-address.test"), null), null);
    assert.equal(outreach.leadSkipReason(lead("a@gone.test", "unknown"), null), null);
    assert.equal(outreach.leadSkipReason(lead("a@mail-domain.test", "ok", "mail-domain.test"), null), null);
  });
  test("it only stops email drafts: the lead is not hidden as Not a fit", () => {
    assert.equal(rules.autoNotFit(lead("a@gone.test"), {}), null);
  });
});
