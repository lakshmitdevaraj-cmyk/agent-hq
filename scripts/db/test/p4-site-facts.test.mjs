// P4 part C4 (F32, site-facts half): the three facts the flags were waiting for, read from the website by plain code:
// how many locations, a real answering service (never "24/7 emergency service"), a template/agency builder. Flag only:
// draftAllowed keeps refusing a flagged lead until Lakshmi keeps it. Pure tests, no database, no outside call.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import "../equiv/ts-ext.mjs";

const page = (body, url = "https://madeup-test.example/") => ({ url, html: `<html><head><title>Made-up Plumbing</title></head><body>${body}</body></html>` });
let sf, ff, sr, loadError;
try {
  sf = await import("../../../netlify/functions/lib/sitefacts.ts");
  ff = await import("../../../netlify/functions/lib/sql/fitflags.ts");
  sr = await import("../../../netlify/functions/lib/sitecheckrun.ts");
} catch (e) { loadError = e; }
const need = () => { if (loadError) throw new Error(`modules did not load: ${loadError.message}`); };

describe("F32 site facts", () => {
  test("modules load", () => need());

  test("locations: 'N locations' in the text, or three or more different street addresses; one address or none is null", () => {
    need();
    assert.equal(sf.locationsCount([page("<p>Visit any of our 7 locations across Texas.</p>")]).count, 7);
    assert.equal(sf.locationsCount([page("<p>We have five offices in the Houston area.</p>")]).count, 5);
    const addrs = "<li>101 Made Up Rd, Katy, TX 77449</li><li>202 Made Up Ave, Cypress, TX 77429</li><li>303 Made Up Blvd, Tomball, TX 77375</li>";
    assert.equal(sf.locationsCount([page(`<ul>${addrs}</ul>`)]).count, 3);
    assert.equal(sf.locationsCount([page("<p>101 Made Up Rd, Katy, TX 77449. Call us.</p>")]), null);
    assert.equal(sf.locationsCount([page("<p>One location, family owned.</p>")]), null);
    assert.equal(sf.locationsCount([page("<p>Our 1 location</p>")]), null);
  });

  test("answering service: a real one counts, '24/7 emergency service' never does", () => {
    need();
    for (const t of ["Our live answering service picks up every call.", "A 24/7 live answering team handles your call.", "Our AI receptionist answers after hours.", "Calls go to our virtual receptionist."]) {
      assert.ok(sf.answeringService([page(`<p>${t}</p>`)]), t);
    }
    for (const t of ["We offer 24/7 emergency service.", "Open 24 hours, call anytime.", "Emergency plumbing at any hour."]) {
      assert.equal(sf.answeringService([page(`<p>${t}</p>`)]), null, t);
    }
    const r = sf.answeringService([page("<p>Our live answering service picks up every call.</p>")]);
    assert.ok(r.name.length <= 40 && r.evidence.length <= 200);
  });

  test("template builder: a known agency/template vendor in the footer or generator tag", () => {
    need();
    assert.ok(sf.templateBuilder([page('<footer>Website powered by Scorpion</footer>')]));
    assert.ok(sf.templateBuilder([{ url: "https://x.example/", html: '<html><head><meta name="generator" content="Thryv Websites"></head><body>hi</body></html>' }]));
    assert.equal(sf.templateBuilder([page("<p>We are a family plumbing company.</p>")]), null);
  });

  test("the flags: each fact raises its flag with the reason; a lead with none has no flag", () => {
    need();
    const base = { name: "Made-up Plumbing", category: "Plumber", website: "https://madeup-test.example", reviews_count: 20, address: "1 Made Up St, Katy, TX 77449" };
    assert.deepEqual(ff.leadFlags({ ...base, site_check: {} }), []);
    assert.equal(ff.leadFlags({ ...base, site_check: { locations_count: 4 } })[0].code, "too_big");
    assert.equal(ff.leadFlags({ ...base, site_check: { booking_tool: "Housecall Pro", answering_service: "live answering service" } })[0].code, "has_answering_booking");
    assert.equal(ff.leadFlags({ ...base, site_check: { template_builder: "Scorpion" } })[0].code, "template_site");
    // answering without a booking tool, or a booking tool alone, is not enough
    assert.deepEqual(ff.leadFlags({ ...base, site_check: { answering_service: "live answering service" } }), []);
    assert.deepEqual(ff.leadFlags({ ...base, site_check: { booking_tool: "Housecall Pro" } }), []);
  });

  test("flag only: draftAllowed refuses a flagged lead, and allows it once Lakshmi kept it", () => {
    need();
    const lead = { name: "Made-up Plumbing", category: "Plumber", website: "https://madeup-test.example", reviews_count: 20, site_check: { locations_count: 4 } };
    const d = ff.draftAllowed(lead);
    assert.equal(d.ok, false); assert.match(d.reason, /locations/);
    assert.equal(ff.draftAllowed({ ...lead, not_fit_kept: true }).ok, true);
  });

  test("the runner's site check stores the three facts on the lead's site_check, with evidence, and a plain re-check keeps what a browser saw", async () => {
    need();
    const home = page('<p>Visit any of our 7 locations.</p><p>Our live answering service picks up every call.</p><footer>Powered by Scorpion</footer><a href="https://book.housecallpro.com/x">Book online</a>');
    const res = await sr.analyzeSite({ name: "Made-up Plumbing", website: "https://madeup-test.example", category: "Plumber" }, [home], "raw");
    const sc = res.fields.site_check;
    assert.equal(sc.locations_count, 7);
    assert.match(sc.answering_service, /answering/i);
    assert.equal(typeof sc.template_builder, "string");
    assert.ok(sc.evidence.locations_count && sc.evidence.answering_service && sc.evidence.template_builder);
    const none = (await sr.analyzeSite({ name: "Made-up Plumbing", website: "https://madeup-test.example" }, [page("<p>Family plumbing.</p>")], "raw")).fields.site_check;
    assert.deepEqual([none.locations_count, none.answering_service, none.template_builder], [null, null, null]);
  });
});
