// UAT round 4, A2: the Lead tracker filter is called "Include test leads" (it adds them to the list, it does not show only them).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const SRC = new URL("../../../src/", import.meta.url);
const files = readdirSync(SRC, { recursive: true }).filter((f) => /\.tsx?$/.test(f));

test('no screen says "Show test leads", and the Lead tracker filter says "Include test leads"', () => {
  for (const f of files) assert.ok(!/show test leads/i.test(readFileSync(new URL(f, SRC), "utf8")), `${f} still says "Show test leads"`);
  assert.match(readFileSync(new URL("pages/Prospects.tsx", SRC), "utf8"), /\["show_test", "Include test leads"\]/);
});
