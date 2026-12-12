// P4 part F1 (8 Dec 2026): rebuild checks. Pure tests, no database, no outside call.
//  b. the subject limit is 3 words: 3 pass, 4 are refused (RULES_VERSION 7 re-checks old drafts)
//  a. the site check must not report Cal.com booking because a domain merely contains "cal" (e.g. "...mechanical.com")
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import "../equiv/ts-ext.mjs";

let sc, loadError;
try { sc = await import("../../../netlify/functions/lib/sitecheck.ts"); } catch (e) { loadError = e; }
const need = () => { if (loadError) throw new Error(`modules did not load: ${loadError.message}`); };
const page = (body, url = "https://madeup-test.example/") => ({ url, html: `<html><body>${body}</body></html>` });
const tool = (body) => sc.detectSignals([page(body)]).signals.booking_tool;

describe("F1a Cal.com is a real cal.com link or embed, not a domain that contains 'cal'", () => {
  test("modules load", () => need());
  test("'mechanical.com' and other '...cal.com' domains do NOT count as Cal.com booking (the bad case)", () => {
    need();
    for (const href of ["https://madeup-mechanical.com/contact", "https://www.metalcal.com/book", "http://typical.com/schedule", "https://my-cal.com/x/"]) {
      assert.notEqual(tool(`<a href="${href}">Book online</a>`), "Cal.com", href);
    }
    assert.equal(tool(`<p>Visit https://madeup-mechanical.com/ today</p>`), null);
  });
  test("real cal.com links and embeds still count", () => {
    need();
    for (const html of [`<a href="https://cal.com/madeup-plumbing">Book</a>`, `<a href="https://www.cal.com/madeup/30min">Book</a>`,
      `<iframe src="https://app.cal.com/madeup/30min"></iframe>`, `<script src="https://app.cal.com/embed/embed.js"></script>`]) {
      assert.equal(tool(html), "Cal.com", html);
    }
  });
});

describe("F1b subject word limit is 3", () => {
  test("3 words pass, 4 are refused, an empty/uppercase/question subject is still refused", async () => {
    const mr = await import("../../../netlify/functions/lib/messagerules.ts");
    const ids = (s) => mr.checkSubject(s).map((h) => h.id);
    assert.ok(!ids("weekend calls katy").includes("subject-long"), "3 words pass");
    assert.ok(!ids("missed calls").includes("subject-long"));
    assert.ok(ids("weekend calls in katy").includes("subject-long"), "4 words are refused");
    assert.ok(mr.checkSubject("weekend calls in katy").every((h) => h.level === "hard" || h.id !== "subject-long"));
    assert.ok(ids("Weekend calls").includes("subject-case"));
    assert.ok(ids("weekend calls?").includes("subject-question"));
  });
  test("the safe repair keeps three words, and the rules version moved to 7 so old drafts are re-checked", async () => {
    const mr = await import("../../../netlify/functions/lib/messagerules.ts");
    assert.equal(mr.tidySubject("Re: Weekend calls in Katy today?"), "weekend calls in");
    assert.equal(mr.checkSubject(mr.tidySubject("Weekend calls in Katy today")).filter((h) => h.id === "subject-long").length, 0);
    assert.ok(mr.RULES_VERSION >= 7);
  });
});

describe("F1c follow-ups count touches logged by hand (pure)", () => {
  const fu = async () => await import("../../../netlify/functions/lib/followups.ts");
  const step = (n, sent) => ({ key: String(n), label: `Email ${n}`, text: "t", sent_at: sent ?? null });
  const base = (steps, hand, extra = {}) => ({ lead_id: "l", campaign_id: "c", name: "Made-up", channel: "email", steps, gaps: [3, 8, 15], today: "2026-11-20", hand, ...extra });
  test("a message sent by hand starts the follow-ups when the first step is still unsent", async () => {
    const { nextFollowUp } = await fu();
    assert.equal(nextFollowUp(base([step(1), step(2), step(3)], [])), null, "without it nothing is due");
    const r = nextFollowUp(base([step(1), step(2), step(3)], ["2026-11-10T15:00:00Z"]));
    assert.equal(r.step_key, "2");
    assert.equal(r.due_date, "2026-11-13");
    assert.equal(r.last_sent_at, "2026-11-10T15:00:00Z");
  });
  test("a later hand-logged message moves the next due date; one that is the same moment as a sent step changes nothing", async () => {
    const { nextFollowUp } = await fu();
    const steps = [step(1, "2026-11-02T15:00:00Z"), step(2), step(3)];
    assert.equal(nextFollowUp(base(steps, [])).due_date, "2026-11-05");
    assert.equal(nextFollowUp(base(steps, ["2026-11-10T15:00:00Z"])).due_date, "2026-11-13");
    assert.equal(nextFollowUp(base(steps, ["2026-11-02T15:00:00Z"])).due_date, "2026-11-05", "the touch that belongs to the step itself");
    assert.equal(nextFollowUp(base(steps, ["2026-10-30T15:00:00Z"])).due_date, "2026-11-05", "an earlier touch does not move it");
  });
});
