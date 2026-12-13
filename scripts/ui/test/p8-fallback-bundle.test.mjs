// Batch 13 Dec, item 14: the Netlify fallback uses the database only, and its functions can read the writing rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const path = (f) => fileURLToPath(new URL(`../../../${f}`, import.meta.url));

test("the two fallback functions build and import no Netlify Blobs", async () => {
  const r = await build({ entryPoints: [path("netlify/functions/runner-watch-background.ts"), path("netlify/functions/runner-run-background.ts")], bundle: true, write: false, metafile: true,
    platform: "node", format: "cjs", outdir: "out", logLevel: "silent" });
  assert.deepEqual(Object.keys(r.metafile.inputs).filter((f) => f.includes("@netlify/blobs") || f.endsWith("lib/blobs.ts")), []);
});

test("netlify.toml ships the writing rules with the run function", () => {
  assert.match(readFileSync(path("netlify.toml"), "utf8"), /\[functions\."runner-run-background"\]\s*\n\s*included_files = \["docs\/writing-rules\.md"\]/);
});
