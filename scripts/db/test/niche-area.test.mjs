// P3 run K: Analytics "By niche" shows the trade and "By area" the place, worked out from the campaign name and its stored
// search sentence. One case per form of name and sentence seen on dev (made-up towns and trades). No database, no network.
import { test } from "node:test";
import assert from "node:assert/strict";

const m = await import("../../../netlify/functions/lib/nicheArea.ts");

const SENT = (trade, place) => `${trade} contractors in ${place}, Texas, USA with at least 4 star ratings`;

// [name, stored niche (the whole search sentence), stored area] -> [niche, area]
const CASES = [
  ["trade then town, state with the same town in the area", ["HVAC Fakeville, TX", SENT("HVAC", "Fakeville"), "Fakeville, TX"], ["HVAC", "Fakeville, TX"]],
  ["'<trade> in <town>'", ["HVAC in Fakeville", SENT("HVAC", "Fakeville") + ".", "Fakeville, TX"], ["HVAC", "Fakeville, TX"]],
  ["en dash", ["HVAC – Fakeville, TX", "HVAC companies in Fakeville, TX", "Fakeville, TX"], ["HVAC", "Fakeville, TX"]],
  ["lower-case town and state in the name", ["HVAC Sample land, Tx", SENT("HVAC", "Sample Land"), "Sample Land, TX"], ["HVAC", "Sample Land, TX"]],
  ["'The' town, area stored as 'Texas, USA'", ["HVAC The Madeups, Tx", SENT("HVAC", "The Madeups"), "The Madeups, Texas, USA"], ["HVAC", "The Madeups, TX"]],
  ["another trade, 'in', area as 'Texas, USA'", ["Roofing in Fakeville", "Roofing contractors in Fakeville, Texas, USA", "Fakeville, Texas, USA"], ["Roofing", "Fakeville, TX"]],
  ["a town outside the US", ["Dentists in Madeupabad India", "I want to target dental clinics in Madeupabad India with a 30 mile radius.", "Madeupabad, India"], ["Dentists", "Madeupabad, India"]],
  ["a trade of several words with an ampersand", ["Med spas & laser clinics – Fakeville, TX", "Medical spas, laser hair removal and electrolysis clinics in Fakeville, TX", "Fakeville, TX"], ["Med spas & laser clinics", "Fakeville, TX"]],
  ["'20 leads' at the end of the sentence", ["Plumbing – Fakeville, TX", "Plumbing in Fakeville, TX, 20 leads.", "Fakeville, TX"], ["Plumbing", "Fakeville, TX"]],
  ["an area with a second place in it is kept as stored", ["HVAC – Fakeville, TX", "HVAC companies in Fakeville, Bigtown, TX", "Fakeville, Bigtown, TX"], ["HVAC", "Fakeville, Bigtown, TX"]],
  ["a quote at the end of the stored sentence", ["HVAC Fakeville, TX", 'HVAC contractors in Fakeville, Texas, USA with at least 4 star ratings"', "Fakeville, TX"], ["HVAC", "Fakeville, TX"]],
  ["the name does not hold the town: the sentence gives trade and place", ["Spring pushes", "Plumbing companies in Springfield, TX", ""], ["Plumbing", "Springfield, TX"]],
  ["nothing usable", ["Test 1", "foo", ""], ["Other", "Other"]],
  ["nothing at all", ["", "", null], ["Other", "Other"]],
];

for (const [what, [name, niche, area], [wantNiche, wantArea]] of CASES) {
  test(`${what}: ${wantNiche} / ${wantArea}`, () => {
    assert.deepEqual(m.nicheAndArea({ name, niche, area }), { niche: wantNiche, area: wantArea });
  });
}

test("the same trade written two ways counts once (case ignored), keeping the first spelling", () => {
  const out = m.groupNicheArea([
    { name: "HVAC Fakeville, TX", niche: "x", area: "Fakeville, TX", leads: 1, sent: 2, replied: 1, bounced: 0 },
    { name: "hvac Fakeville, Texas", niche: "x", area: "Fakeville, Texas, USA", leads: 3, sent: 4, replied: 0, bounced: 1 },
  ]);
  assert.equal(out.by_niche.length, 1);
  assert.deepEqual([out.by_niche[0].name, out.by_niche[0].leads, out.by_niche[0].sent, out.by_niche[0].replied, out.by_niche[0].bounced], ["HVAC", 4, 6, 1, 1]);
  assert.equal(out.by_area.length, 1);
});

test("groups are listed by emails sent, biggest first, then by name", () => {
  const rows = [
    { name: "Plumbing Fakeville, TX", niche: "", area: "Fakeville, TX", leads: 1, sent: 1, replied: 0, bounced: 0 },
    { name: "HVAC Fakeville, TX", niche: "", area: "Fakeville, TX", leads: 1, sent: 5, replied: 0, bounced: 0 },
  ];
  assert.deepEqual(m.groupNicheArea(rows).by_niche.map((r) => r.name), ["HVAC", "Plumbing"]);
});
