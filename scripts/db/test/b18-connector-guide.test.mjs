// Batch 18 Dec, item 10: every connector tool is in the guide. Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

test("docs/connector-tools.md names every tool", async () => {
  await import("../equiv/ts-ext.mjs");
  const { TOOLS } = await import("../../../netlify/functions/lib/connector/tools.ts");
  const guide = readFileSync(new URL("../../../docs/connector-tools.md", import.meta.url), "utf8");
  assert.deepEqual(TOOLS.filter((t) => !guide.includes(`| \`${t.name}\` |`)).map((t) => t.name), []);
});
