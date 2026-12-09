// P4 part F4: the rows of the usage and limits card. Pure, no database.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import "../equiv/ts-ext.mjs";
const uv = await import("../../../netlify/functions/lib/usageview.ts");
const NOW = new Date("2026-12-08T10:00:00Z"); // 15:30 IST, 02:00 Pacific on 8 Dec
const row = (rows, k) => rows.find((r) => r.key === k);

describe("F4 usage card rows", () => {
  test("one row for each service (DeepSeek is not used, AgentMail has a day row and a month row), in the list order; Retell would be one more entry", () => {
    const rows = uv.usageRows({}, {}, NOW);
    assert.deepEqual(rows.map((r) => r.key), ["apify", "neon", "gemini", "netlify", "agentmail", "agentmail_month", "instabox", "github"]);
    const more = uv.usageRows({}, {}, NOW, [...uv.SERVICES, { key: "retell", label: "Retell", period: "month", unit: "minutes", source: "counted", url: "https://retellai.com" }]);
    assert.equal(more.length, 9); assert.ok(!rows.some((r) => r.key === "deepseek")); assert.equal(row(more, "retell").used, 0);
  });
  test("the bar is amber from 80 % and red from 95 %, nothing below; no limit gives no colour", () => {
    assert.equal(uv.levelOf(79, 100), "ok"); assert.equal(uv.levelOf(80, 100), "amber"); assert.equal(uv.levelOf(94, 100), "amber");
    assert.equal(uv.levelOf(95, 100), "red"); assert.equal(uv.levelOf(300, 100), "red");
    assert.equal(uv.levelOf(5, null), "unknown"); assert.equal(uv.levelOf(5, 0), "unknown"); assert.equal(uv.levelOf(null, 100), "unknown");
    const r = row(uv.usageRows({ gemini: { today: 96, month: 500, bytes_today: 0 } }, { gemini: { limit: 100 } }, NOW), "gemini");
    assert.deepEqual([r.used, r.limit, r.level, Math.round(r.percent)], [96, 100, "red", 96]);
  });
  test("a counted day service shows today's count; a monthly one shows the billing month's", () => {
    const rows = uv.usageRows({ gemini: { today: 7, month: 70, bytes_today: 0 }, apify: { today: 2, month: 30, bytes_today: 0 } }, { apify: { limit: 100 } }, NOW);
    assert.equal(row(rows, "gemini").used, 7); assert.equal(row(rows, "apify").used, 30);
  });
  test("services with no usage number we can read for free say 'check on the site' with a link and still show their limit", () => {
    const rows = uv.usageRows({}, { neon: { limit: 191 } }, NOW);
    for (const k of ["neon", "netlify", "instabox", "github"]) {
      const r = row(rows, k);
      assert.equal(r.source, "site"); assert.equal(r.used, null); assert.equal(r.link_text, "check on the site"); assert.match(r.url, /^https:\/\//); assert.equal(r.level, "unknown");
    }
    assert.equal(row(rows, "neon").limit, 191);
  });
  test("reset: Gemini's day resets at midnight Pacific (the date in its own zone), the others at midnight UTC; monthly ones on the billing day", () => {
    const rows = uv.usageRows({}, { apify: { billing_day: 15 } }, NOW);
    assert.equal(row(rows, "gemini").resets_on, "2026-12-09"); assert.match(row(rows, "gemini").resets_note, /Los Angeles|Pacific|Los_Angeles/i);
    const late = uv.usageRows({}, {}, new Date("2026-12-08T07:45:00Z")); // 13:15 IST = 23:45 Pacific on 7 Dec: still the 7th there
    assert.equal(row(late, "gemini").resets_on, "2026-12-08");
    assert.equal(row(rows, "agentmail").resets_on, "2026-12-09"); assert.match(row(rows, "agentmail").resets_note, /UTC/);
    assert.equal(row(rows, "apify").resets_on, "2026-12-15");
    assert.equal(uv.cycleOf("2026-12-20", 15).start, "2026-12-15"); assert.equal(uv.cycleOf("2026-12-10", 15).start, "2026-11-15");
    assert.equal(uv.cycleOf("2026-12-31", 1).next, "2027-01-01");
  });
  test("AgentMail's published Free limit is the default until Lakshmi saves her own, and says so", () => {
    const r = row(uv.usageRows({}, {}, NOW), "agentmail");
    assert.deepEqual([r.limit, r.limit_is_default], [100, true]);
    const own = row(uv.usageRows({}, { agentmail: { limit: 1000 } }, NOW), "agentmail");
    assert.deepEqual([own.limit, own.limit_is_default], [1000, false]);
  });
  test("AgentMail also shows 3,000 a month, from the same count over the billing month", () => {
    const rows = uv.usageRows({ agentmail: { today: 12, month: 420, bytes_today: 0 } }, {}, NOW);
    const d = row(rows, "agentmail"), m = row(rows, "agentmail_month");
    assert.deepEqual([d.used, d.limit, m.used, m.limit, m.limit_is_default], [12, 100, 420, 3000, true]);
    assert.equal(m.period, "month");
  });
  test("Apify: a free read from Apify (USD used and its monthly cap) replaces our run count; a limit saved in Settings still wins; no read = the plan defaults ($5, the 24th)", () => {
    const reads = { apify: { used: 3.5, limit: 5, unit: "USD this month", ends_on: "2026-12-20" } };
    const a = row(uv.usageRows({ apify: { today: 1, month: 9, bytes_today: 0 } }, {}, NOW, uv.SERVICES, reads), "apify");
    assert.deepEqual([a.used, a.limit, a.unit, a.resets_on, a.level], [3.5, 5, "USD this month", "2026-12-20", "ok"]);
    const own = row(uv.usageRows({}, { apify: { limit: 3.6 } }, NOW, uv.SERVICES, reads), "apify");
    assert.equal(own.limit, 3.6); assert.equal(own.level, "red");
    const none = row(uv.usageRows({ apify: { today: 1, month: 9, bytes_today: 0 } }, {}, NOW), "apify");
    // UAT 6: with no read and no limit of your own, Apify shows the plan's defaults: $5 a month, resets on the 24th; no number is made up from run counts.
    assert.deepEqual([none.used, none.unit, none.limit, none.limit_is_default, none.resets_on, none.level], [null, "USD this month", 5, true, "2026-12-24", "unknown"]);
    assert.equal(row(uv.usageRows({}, {}, new Date("2026-12-25T10:00:00Z")), "apify").resets_on, "2027-01-24");
    assert.equal(row(uv.usageRows({}, { apify: { billing_day: 15 } }, NOW), "apify").resets_on, "2026-12-15", "a day saved in Settings wins");
  });
});
