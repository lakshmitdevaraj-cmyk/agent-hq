// UAT 4: the campaign Activity tab can be searched and filtered by type (pure helpers; the tab uses them on the rows it has loaded).
import test from "node:test";
import assert from "node:assert/strict";
import { filterActivity, activityTypes, typeLabel } from "../../../src/lib/activity.ts";

const rows = [
  { id: "1", created_at: "2026-12-01T10:00:00Z", category: "content", summary: "You wrote an email (four-step step 1/4) for Made-up Plumbing" },
  { id: "2", created_at: "2026-12-01T11:00:00Z", category: "send", summary: "Sent 3 emails" },
  { id: "3", created_at: "2026-12-01T12:00:00Z", category: "system", summary: "Webhook received an event" },
  { id: "4", created_at: "2026-12-01T13:00:00Z", category: null, summary: "Something with no type" },
];

test("search matches the text, ignoring case and extra spaces", () => {
  assert.deepEqual(filterActivity(rows, { q: "  MADE-UP  ", type: "" }).map((r) => r.id), ["1"]);
  assert.deepEqual(filterActivity(rows, { q: "", type: "" }).length, 4);
  assert.deepEqual(filterActivity(rows, { q: "nothing like this", type: "" }), []);
});
test("the type filter keeps one category; 'other' is the rows with none", () => {
  assert.deepEqual(filterActivity(rows, { q: "", type: "send" }).map((r) => r.id), ["2"]);
  assert.deepEqual(filterActivity(rows, { q: "", type: "other" }).map((r) => r.id), ["4"]);
  assert.deepEqual(filterActivity(rows, { q: "sent", type: "content" }), [], "both must match");
});
test("the types offered are the ones present, in a fixed order, with plain names", () => {
  assert.deepEqual(activityTypes(rows).map((t) => t.value), ["content", "send", "system", "other"]);
  assert.equal(typeLabel("content"), "Writing");
  assert.equal(typeLabel("weird"), "weird");
});

