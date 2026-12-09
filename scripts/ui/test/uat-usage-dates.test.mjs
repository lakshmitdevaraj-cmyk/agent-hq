import test from "node:test";
import assert from "node:assert/strict";

// UAT 5 / 6: plain dates on the usage card.
import { formatDay } from "../../../src/lib/utils.ts";
test("usage card dates read as '1 Jan 2027', not '2027-01-01'", () => {
  assert.equal(formatDay("2027-01-01"), "1 Jan 2027");
  assert.equal(formatDay("2026-12-24"), "24 Dec 2026");
  assert.equal(formatDay("2026-12-24T23:59:59Z"), "24 Dec 2026");
  assert.equal(formatDay(null), "");
});
