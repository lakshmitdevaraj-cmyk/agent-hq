// Batch 13 Dec, items 4, 5 and 26: confirming the owner, "Keep anyway" on a fit flag, and the amber "unconfirmed" label.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import "../../db/equiv/ts-ext.mjs";

const read = (f) => readFileSync(new URL(`../../../src/${f}`, import.meta.url), "utf8");
const load = async () => ({ o: await import("../../../src/lib/ownerField.ts"), f: await import("../../../src/lib/fitFlags.ts") });

test("item 4: an unconfirmed name can be confirmed as it stands", async () => {
  const { o } = await load();
  const low = { owner_name: "Dana Mockett", owner_confidence: "low" };
  assert.deepEqual(o.ownerButton("Dana Mockett", low), { label: "Confirm", enabled: true });
  assert.deepEqual(o.ownerButton("Dana M", low), { label: "Save", enabled: true });
  assert.deepEqual(o.ownerButton("Dana Mockett", { ...low, owner_confidence: "high" }), { label: "Save", enabled: false });
  assert.deepEqual(o.ownerButton("", { owner_name: null }), { label: "Save", enabled: false });
  assert.match(read("components/SiteDetails.tsx"), /ownerButton\(value, lead\)/);
});

test("item 5: every flag is listed with Keep anyway, and Undo once kept", async () => {
  const { f } = await load();
  const flags = [{ code: "template_site", detail: "a keyword domain" }, { code: "has_answering_booking", detail: "already books online" }];
  assert.deepEqual(f.fitFlagView({ fit_flags: flags }), { lines: ["a keyword domain", "already books online"], kept: false, button: "Keep anyway" });
  assert.equal(f.fitFlagView({ fit_flags: flags, not_fit_kept: true }).button, "Undo");
  assert.equal(f.fitFlagView({ fit_flags: [] }), null);
  assert.equal(f.fitFlagView({}), null);
  for (const file of ["components/tracker/LeadPanel.tsx", "pages/CampaignDetail.tsx"]) assert.match(read(file), /<FitFlags\b/, file);
});

test("item 26: unconfirmed is its own amber label, in the row and beside the field", () => {
  assert.match(read("pages/CampaignDetail.tsx"), /<Unconfirmed\b/);
  assert.match(read("components/SiteDetails.tsx"), /<Unconfirmed\b/);
  assert.match(read("components/SiteDetails.tsx"), /function Unconfirmed[\s\S]{0,200}tag-warn/);
});
