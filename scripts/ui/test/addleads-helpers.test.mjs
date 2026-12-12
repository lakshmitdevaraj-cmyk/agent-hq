// P3 run I (A1): CSV reading, column mapping and the preview line. Made-up data, no network.
import test from "node:test";
import assert from "node:assert/strict";
const a = await import("../../../src/lib/addLeads.ts");

test("readCsv: quotes, doubled quotes, commas and new lines inside quotes, CRLF, BOM, blank lines", () => {
  const rows = a.readCsv('﻿Name,Phone\r\n"Sample, Plumbing ""Co""",555-0100\r\n\r\n"Two\nlines",\r\n');
  assert.deepEqual(rows, [["Name", "Phone"], ['Sample, Plumbing "Co"', "555-0100"], ["Two\nlines", ""]]);
});

test("guessMapping: common header names in any order and case; a column is used once", () => {
  const m = a.guessMapping(["Company Name", "E-mail", "Telephone", "Site", "Google Maps", "Notes"]);
  assert.deepEqual(m, { name: 0, email: 1, phone: 2, website: 3, link: 4, address: null, category: null });
  assert.equal(a.guessMapping(["Business", "Business Name"]).name, 0);
  assert.equal(a.guessMapping(["x", "y"]).name, null);
});

test("applyMapping: only mapped columns, empty cells left out, empty rows dropped", () => {
  const rows = [["Sample A", "a@sample.test", ""], ["", "", ""], ["Sample B", "", "555-0100"]];
  const out = a.applyMapping(rows, { name: 0, email: 1, phone: 2, website: null, link: null, address: null, category: null });
  assert.deepEqual(out, [{ name: "Sample A", email: "a@sample.test" }, { name: "Sample B", phone: "555-0100" }]);
  assert.deepEqual(a.applyMapping([["Sample C", "x"]], { name: 0, email: null, phone: null, website: null, link: null, address: null, category: null }), [{ name: "Sample C" }]);
});

test("mappingProblem: says what is wrong before anything is sent", () => {
  const ok = { name: 0, email: 1, phone: null, website: null, link: null, address: null, category: null };
  assert.equal(a.mappingProblem(ok, 3), "");
  assert.match(a.mappingProblem({ ...ok, name: null }, 3), /business name/);
  assert.match(a.mappingProblem({ ...ok, email: null }, 3), /at least one of/);
  assert.match(a.mappingProblem(ok, 0), /no rows/);
  assert.match(a.mappingProblem(ok, 501), /At most 500/);
});

test("previewSummary", () => {
  assert.equal(a.previewSummary({ added: [1, 2, 3], duplicates: [], refused: [] }), "3 will be added");
  assert.equal(a.previewSummary({ added: [1], duplicates: [1], refused: [1, 2] }), "1 will be added, 1 already exists, 2 can't be added");
  assert.equal(a.previewSummary({ added: [], duplicates: [1, 2], refused: [] }), "0 will be added, 2 already exist");
});
