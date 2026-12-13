// Batch 13 Dec, items 6, 7, 8, 9 and 28: what the website check concludes. Plain functions, invented pages only.
import { before, describe, test } from "node:test";
import assert from "node:assert/strict";
import "../equiv/ts-ext.mjs";

let sc, run, ff, lf;
before(async () => {
  sc = await import("../../../netlify/functions/lib/sitecheck.ts");
  run = await import("../../../netlify/functions/lib/sitecheckrun.ts");
  ff = await import("../../../netlify/functions/lib/sql/fitflags.ts");
  lf = await import("../../../netlify/functions/lib/leadflags.ts");
});

const URL0 = "https://plumbingofmadeupville.test";
const page = (body, url = URL0 + "/") => ({ url, html: `<html><head><title>Made-up Plumbing</title><meta name="viewport" content="width=device-width"></head><body>${body}</body></html>` });
const LEAD = { id: "l1", name: "Made-up Plumbing Co", website: URL0, category: "Plumber", address: "9 Made Up Rd, Madeupville, TX 75001", reviews_count: 40 };
const check = async (body, lead = LEAD) => (await run.analyzeSite(lead, [page(body)], "raw")).fields;
const flagCodes = async (body, lead = LEAD) => { const f = await check(body, lead); return ff.leadFlags({ ...lead, ...f }).map((x) => x.code); };

const HCP = `<script src="https://chat.housecallpro.com/proChat.js" data-organization="x"></script>`;
const TIDIO = `<script src="//code.tidio.co/abc.js"></script>`;
const BOOK = `<iframe src="https://book.housecallpro.com/lead-form/made-up/abc"></iframe>`;

describe("item 6: a chat that only takes a message is not live chat", () => {
  test("Housecall Pro chat plus online booking does not flag the lead; the chat is still recorded", async () => {
    const f = await check(HCP + BOOK);
    assert.equal(f.site_check.chat_widget, "Housecall Pro chat", "she is never told the site has no chat");
    assert.ok(f.site_check.booking_tool);
    assert.ok(!(await flagCodes(HCP + BOOK)).includes("has_answering_booking"));
  });
  test("a chat that says it is unavailable does not flag either", async () => {
    const f = await check(TIDIO + BOOK + "<p>Live chat is currently unavailable</p>");
    assert.equal(f.site_check.chat_live, false);
    assert.ok(!(await flagCodes(TIDIO + BOOK + "<p>Live chat is currently unavailable</p>")).includes("has_answering_booking"));
  });
  test("a working chat plus booking still flags", async () => {
    assert.ok((await flagCodes(TIDIO + BOOK)).includes("has_answering_booking"));
  });
});

describe("item 7: a real business is not flagged for its web address or its template", () => {
  const AGENCY = `<footer>Website powered by Scorpion</footer>`;
  test("with no sign of a real business, the keyword address is flagged", async () => {
    const f = await check("<p>Fast plumbing service. Call now.</p>");
    assert.ok(f.site_check.lead_gen_listing, "lead-gen sign");
    assert.ok((await flagCodes("<p>Fast plumbing service. Call now.</p>")).includes("template_site"));
    assert.ok(lf.domainLeadGenFlag(LEAD));
  });
  for (const [what, body] of [
    ["years in business", "<p>Serving families since 1952.</p>"],
    ["a licence number", "<p>Master Plumber License #M-12345</p>"],
    ["a street address in the lead's town", "<p>Visit us: 412 Invented Oak Street, Madeupville, TX 75001</p>"],
  ]) {
    test(`${what}: no keyword-address flag and no template flag`, async () => {
      const f = await check(body + AGENCY);
      assert.equal(f.site_check.lead_gen_listing, null);
      const codes = await flagCodes(body + AGENCY);
      assert.ok(!codes.includes("template_site"), codes.join());
      assert.equal(lf.domainLeadGenFlag({ ...LEAD, ...f }), null);
    });
  }
  test("a street address in another town does not clear it", async () => {
    const f = await check("<p>412 Invented Oak Street, Otherburg, TX 75002</p>");
    assert.ok(f.site_check.lead_gen_listing);
  });
});

describe("item 8: 'you speak directly with <Name>, the owner'", () => {
  const SAYS = "<p>When you call, you speak directly with Dana, the owner.</p>";
  test("a saved unconfirmed full name with that first name becomes confirmed", async () => {
    const f = await check(SAYS, { ...LEAD, owner_name: "Dana Mockett", owner_confidence: "low", owner_source: "meet name" });
    assert.equal(f.owner_name, "Dana Mockett");
    assert.equal(f.owner_confidence, "high");
    assert.equal(f.contact_name, "Dana Mockett");
  });
  test("with nothing saved, the first name is saved as confirmed", async () => {
    const f = await check(SAYS);
    assert.equal(f.owner_name, "Dana");
    assert.equal(f.owner_confidence, "high");
  });
  test("a different first name does not confirm the saved one", async () => {
    const f = await check("<p>You speak directly with Robin, the owner.</p>", { ...LEAD, owner_name: "Dana Mockett", owner_confidence: "low" });
    assert.equal(f.owner_name, "Robin");
  });
  test("without the words 'the owner' nothing is saved", async () => {
    const f = await check("<p>You speak directly with Dana, our dispatcher.</p>");
    assert.ok(!f.owner_name);
  });
});

describe("item 9: a copyright range written with HTML entities", () => {
  for (const text of ["© 2023&ndash;2026 Made-up", "&copy; 2023 &#8211; 2026 Made-up", "Copyright 2023&#x2013;2026"]) {
    test(`${text} is not old`, () => {
      const f = sc.websiteFacts([page(`<footer>${text}</footer>`)], { via: "raw", jsBuilt: false, now: new Date("2026-12-13T00:00:00Z") }).find((x) => x.key === "old_copyright");
      assert.equal(f.value, false, f.evidence.text);
    });
  }
});

describe("item 28: placeholder social links are dropped, without opening any page", () => {
  const links = (hrefs) => sc.extractSocial([page(hrefs.map((h) => `<a href="${h}">x</a>`).join(""))]).social;
  test("template defaults are not the business's page", () => {
    const s = links(["https://www.facebook.com/yourpage", "https://www.facebook.com/wix", "https://www.facebook.com/profile.php", "https://instagram.com/yourusername", "https://www.linkedin.com/company/yourcompany"]);
    assert.ok(!s.facebook && !s.instagram && !s.linkedin_company, JSON.stringify(s));
  });
  test("a real-looking page is kept, and wins over an earlier placeholder", () => {
    const s = links(["https://facebook.com/yourpage", "https://www.facebook.com/madeupplumbingco", "https://www.facebook.com/profile.php?id=1000123", "https://instagram.com/madeupplumbing"]);
    assert.equal(s.facebook, "https://www.facebook.com/madeupplumbingco");
    assert.equal(s.instagram, "https://instagram.com/madeupplumbing");
  });
});
