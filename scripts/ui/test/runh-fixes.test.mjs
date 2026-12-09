// P3 run H fixes: tile names and small lines for Today and Outreach (plain helpers in src/lib/today.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { todayTiles, outreachTiles, bouncePercent, missingKeyText } from "../../../src/lib/today.ts";

const tilesIn = { replies_to_answer: 3, emails_ready: 12, emails_waiting_check: 5, email_followups_due: 9, email_followups_late: 2, social_due: { total: 4, facebook: 3, instagram: 1, linkedin: 0 } };

test("Today: four tiles, each name says what is counted and whether it is leads or emails", () => {
  const t = todayTiles(tilesIn);
  assert.deepEqual(t.map((x) => x.name), ["Replies to answer", "Emails ready to send", "Email follow-ups due", "Social messages due"]);
  assert.deepEqual(t.map((x) => x.value), [3, 12, 9, 4]);
});

test("Today: small lines. Waiting for your check, late only when there are any, Facebook and Instagram (LinkedIn only when it has some); no 'room for' line", () => {
  const t = todayTiles(tilesIn);
  assert.equal(t[0].small, null);
  assert.equal(t[1].small, "5 waiting for your check");
  assert.equal(t[2].small, "2 late");
  assert.equal(t[3].small, "3 Facebook · 1 Instagram");
  assert.equal(todayTiles({ ...tilesIn, email_followups_late: 0 })[2].small, null, "nothing late: no line");
  assert.equal(todayTiles({ ...tilesIn, social_due: { total: 6, facebook: 3, instagram: 1, linkedin: 2 } })[3].small, "3 Facebook · 1 Instagram · 2 LinkedIn");
  assert.ok(!t.some((x) => /room for|limit/i.test(String(x.small))));
});

test("UAT 2: the ready tile says how many can go today out of how many are ready ('30 of 74', daily limit 30), plain when all fit", () => {
  const t = todayTiles({ ...tilesIn, emails_ready: 74, emails_today: 30, daily_limit: 30 });
  assert.equal(t[1].text, "30 of 74");
  assert.equal(t[1].small, "daily limit 30 · 5 waiting for your check");
  assert.equal(t[1].value, 74);
  const all = todayTiles({ ...tilesIn, emails_ready: 12, emails_today: 12, daily_limit: 30 });
  assert.equal(all[1].text, undefined);
  assert.equal(all[1].small, "5 waiting for your check");
});

test("Today: the tiles link where the work is", () => {
  const t = todayTiles(tilesIn);
  assert.equal(t[0].to, "/inbox");
  assert.equal(t[2].to, "/followups");
});

const stats = { leads_found: 571, leads_with_email: 400, sent_by_step: { 1: 100, 2: 40, 3: 10, 4: 2 }, sent_total: 152, bounced: 12, replies_received: 7 };

test("Outreach: eight tiles, two rows of four, with the agreed names and no Clicks tile", () => {
  const t = outreachTiles(stats);
  assert.deepEqual(t.map((x) => x.name), ["Leads found", "Leads with email", "Email 1 sent", "Email 2 sent", "Email 3 sent", "Email 4 sent", "Emails bounced", "Replies received"]);
  assert.deepEqual(t.map((x) => x.value), [571, 400, 100, 40, 10, 2, 12, 7]);
  assert.ok(!t.some((x) => /click/i.test(x.name)));
  assert.ok(!t.some((x) => /first|second|third|fourth/i.test(x.name)), "numbers, not first / second");
});

test("Outreach: bounced says its percentage of sent", () => {
  assert.equal(outreachTiles(stats)[6].small, "7.9% of sent");
  assert.equal(outreachTiles({ ...stats, bounced: 0 })[6].small, "0% of sent");
  assert.equal(outreachTiles({ ...stats, sent_total: 0, bounced: 0 })[6].small, "0% of sent", "nothing sent: no divide by zero");
});

test("bouncePercent rounds to one decimal and never divides by zero", () => {
  assert.equal(bouncePercent(12, 152), 7.9);
  assert.equal(bouncePercent(1, 3), 33.3);
  assert.equal(bouncePercent(0, 0), 0);
  assert.equal(bouncePercent(5, 0), 0);
  assert.equal(bouncePercent(2, 100), 2);
});

test("the missing-key banner names exactly which key is missing, and is absent when none is", () => {
  assert.equal(missingKeyText([]), null);
  assert.equal(missingKeyText(["Gemini"]), "The Gemini key is missing. Add it in Settings.");
  assert.equal(missingKeyText(["Apify", "AgentMail"]), "The Apify and AgentMail keys are missing. Add them in Settings.");
  assert.equal(missingKeyText(["Gemini", "Apify", "AgentMail"]), "The Gemini, Apify and AgentMail keys are missing. Add them in Settings.");
});
