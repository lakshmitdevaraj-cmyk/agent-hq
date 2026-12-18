// P4 part C3 (F42) on alcance-test, every transaction rolled back, a fake Apify (no real call, no credit):
//  - the screenshot store: at most 60 KB, a reason when there is none, a stored picture is never replaced by "none"
//  - the daily cleanup: removes a picture 60 days after Do not contact, or after the last message was sent with no reply;
//    never for a lead who replied (Interested, Not now) or is still being contacted
//  - the lead panel's getter says WHY there is no picture, and "Removed after 60 days"; a list never carries a picture
//  - the runner job `browser_check`: pictures saved, a reason for every lead without one, counts only in the log
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

const CID = "p4b-camp";
const DAY = 86_400_000;
const jpeg = (bytes) => Buffer.alloc(bytes, 7).toString("base64");
let n, ss, job, rj, rn, lg, ra, ld, loadError;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  try {
    ss = await import("../../../netlify/functions/lib/sql/screenshots.ts");
    job = await import("../../../runner/jobs/browsercheck.ts");
    rj = await import("../../../netlify/functions/lib/sql/runnerjobs.ts");
    rn = await import("../../../runner/run.ts");
    lg = await import("../../../runner/log.ts");
    ra = await import("../../../netlify/functions/lib/sql/runneractions.ts");
    ld = await import("../../../netlify/functions/lib/sql/leads.ts");
  } catch (e) { loadError = e; }
});
after(() => n?.close());
const need = () => { if (loadError) throw new Error(`modules did not load: ${loadError.message}`); };

async function seed(tx, leads) {
  await tx`insert into campaigns (id, blob_key, name, niche, area, country, time_zone, any_trade, default_sender_name, created_at, updated_at, data)
           values (${CID}, ${CID}, 'Made-up Campaign p4b', 'plumber', 'Katy, TX', 'US', 'America/Chicago', true, 'Made-up Sender', now(), now(), '{}')`;
  for (const l of leads) {
    await tx`insert into leads (id, campaign_id, blob_key, name, email, email_key, website, category, address, reviews_count, created_at, stop_state, do_not_contact_at, site_check, data)
      values (${l.id}, ${CID}, ${l.id}, ${`Made-up Plumbing ${l.id}`}, ${l.email === undefined ? `${l.id}@madeup-test.com` : l.email}, ${l.email === undefined ? `${l.id}@madeup-test.com` : l.email},
              ${l.website === undefined ? `https://${l.id}.madeup-test.com` : l.website}, 'Plumber', '1 Made Up St, Katy, TX 77449', 20, now(), ${l.stop ?? "none"},
              ${l.dnc ?? null}, ${tx.json(l.site_check ?? { needs_browser: true, via: "raw" })}, '{}')`;
  }
}
const shotRow = async (tx, id) => (await tx`select * from lead_screenshots where lead_id = ${id}`)[0];
const daysAgo = (d) => new Date(Date.now() - d * DAY);

describe("F42: screenshot store", () => {
  test("modules load", () => need());

  test("a picture up to 60 KB is kept; a bigger one is refused with the reason 'too_big'", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-a" }, { id: "p4b-b" }]);
      assert.deepEqual(await ss.saveScreenshot(tx, CID, "p4b-a", jpeg(60_000)), { status: "ok", bytes: 60_000 });
      assert.equal((await shotRow(tx, "p4b-a")).status, "ok");
      const big = await ss.saveScreenshot(tx, CID, "p4b-b", jpeg(61_441));
      assert.deepEqual(big, { status: "none", reason: "too_big" });
      const r = await shotRow(tx, "p4b-b");
      assert.deepEqual([r.status, r.reason, r.jpeg], ["none", "too_big", null]);
    });
  });

  test("the database itself refuses a 'ok' row over 60 KB", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-a" }]);
      await tx`savepoint s`;
      await assert.rejects(() => tx`insert into lead_screenshots (campaign_id, lead_id, jpeg, bytes, saved_at, status) values (${CID}, 'p4b-a', ${Buffer.alloc(70_000)}, 70000, now(), 'ok')`, /lead_screenshots_small/);
    });
  });

  test("'no picture' never replaces a stored picture; it does replace an older reason", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-a" }, { id: "p4b-b" }]);
      await ss.saveScreenshot(tx, CID, "p4b-a", jpeg(1000));
      await ss.saveNoScreenshot(tx, CID, "p4b-a", "blocked");
      assert.equal((await shotRow(tx, "p4b-a")).status, "ok");
      await ss.saveNoScreenshot(tx, CID, "p4b-b", "blocked");
      await ss.saveNoScreenshot(tx, CID, "p4b-b", "site_did_not_load");
      assert.equal((await shotRow(tx, "p4b-b")).reason, "site_did_not_load");
    });
  });

  test("the lead panel getter: picture, the reason when none, 'Removed after 60 days' with Take again, 'not checked yet' with no row", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-a" }, { id: "p4b-b" }, { id: "p4b-c" }, { id: "p4b-d" }, { id: "p4b-e", website: null }]);
      await ss.saveScreenshot(tx, CID, "p4b-a", jpeg(500));
      await ss.saveNoScreenshot(tx, CID, "p4b-b", "blocked");
      await tx`insert into lead_screenshots (campaign_id, lead_id, jpeg, bytes, saved_at, status, reason, removed_at) values (${CID}, 'p4b-c', null, null, now(), 'removed', 'closed_60_days', now())`;
      const get = (id) => ld.screenshot(tx, { campaign_id: CID, lead_id: id });
      const a = await get("p4b-a"); assert.equal(a.found, true); assert.match(a.data_url, /^data:image\/jpeg;base64,/);
      const b = await get("p4b-b"); assert.deepEqual([b.found, b.why], [false, "The website blocked the browser check."]);
      const c = await get("p4b-c"); assert.deepEqual([c.found, c.removed, c.why, c.can_retake], [false, true, "Removed after 60 days", true]);
      const d = await get("p4b-d"); assert.deepEqual([d.found, d.why], [false, "The browser check has not run for this lead yet."]);
      const e = await get("p4b-e"); assert.deepEqual([e.found, e.why], [false, "This lead has no website."]);
    });
  });

  test("a list never carries a picture (the table is read only by the lead panel getter)", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-a" }]);
      await ss.saveScreenshot(tx, CID, "p4b-a", jpeg(500));
      const rows = await ld.list(tx, { campaign_id: CID });
      assert.ok(rows.length >= 1);
      assert.ok(!JSON.stringify(rows).includes("jpeg") && !JSON.stringify(rows).includes("data:image"));
    });
  });
});

describe("F42: the daily cleanup (60 days)", () => {
  test("Do not contact: removed after 60 days, kept before", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-old", stop: "do_not_contact", dnc: daysAgo(61) }, { id: "p4b-new", stop: "do_not_contact", dnc: daysAgo(30) }]);
      for (const id of ["p4b-old", "p4b-new"]) await ss.saveScreenshot(tx, CID, id, jpeg(900));
      const removed = await ss.cleanupScreenshots(tx);
      assert.equal(removed, 1);
      const o = await shotRow(tx, "p4b-old"); assert.deepEqual([o.status, o.reason, o.jpeg, o.bytes], ["removed", "closed_60_days", null, null]); assert.ok(o.removed_at);
      assert.equal((await shotRow(tx, "p4b-new")).status, "ok");
    });
  });

  test("last message sent 60+ days ago with no reply: removed; recent, never contacted, replied, still being contacted: kept", async () => {
    need();
    await n.callWrite(async (tx) => {
      const ids = ["p4b-quiet", "p4b-recent", "p4b-never", "p4b-interested", "p4b-notnow", "p4b-active", "p4b-social", "p4b-draftonly"];
      await seed(tx, ids.map((id) => ({ id, stop: id === "p4b-interested" || id === "p4b-notnow" ? "replied" : "none" })));
      for (const id of ids) await ss.saveScreenshot(tx, CID, id, jpeg(900));
      const sent = async (id, when, table = "emails", status = "sent") => {
        if (table === "emails") await tx`insert into emails ${tx({ id: `e-${id}-${status}`, blob_key: `${CID}/e-${id}-${status}`, campaign_id: CID, lead_id: id, to_email: `${id}@madeup-test.com`, to_key: `${id}@madeup-test.com`, subject: "x", body_text: "x", body_html: "<p>x</p>", sender_name: "S", step: 1, sequence_total: 1, framework: "one-off", status, is_duplicate: false, sent_at: status === "sent" ? when : null, created_at: when, updated_at: when, data: tx.json({}) })}`;
        else await tx`insert into social_messages ${tx({ id: `s-${id}`, blob_key: `${CID}/s-${id}`, campaign_id: CID, lead_id: id, channel: "facebook", step: 2, step_key: "message", status: "sent", sent_at: when, is_duplicate: false, created_at: when, updated_at: when, data: tx.json({}) })}`;
      };
      await sent("p4b-quiet", daysAgo(70)); await sent("p4b-recent", daysAgo(10));
      await sent("p4b-interested", daysAgo(90)); await sent("p4b-notnow", daysAgo(90)); await sent("p4b-active", daysAgo(90));
      await sent("p4b-social", daysAgo(80), "social");
      await sent("p4b-draftonly", daysAgo(90), "emails", "drafted");
      await tx`insert into replies (id, blob_key, campaign_id, lead_id, from_address, from_key, received_at, kind, data) values ('r-int', 'r-int', ${CID}, 'p4b-interested', 'x@madeup-test.com', 'x@madeup-test.com', ${daysAgo(80)}, 'person', '{}')`;
      await tx`update leads set data = data || '{"reply_status":"interested"}' where id = 'p4b-interested'`;
      await tx`update leads set data = data || '{"reply_status":"not_now"}' where id = 'p4b-notnow'`;
      await tx`insert into follow_ups (lead_id, channel, campaign_id, step_key, position, due_date, stopped_reason) values ('p4b-active', 'email', ${CID}, 'follow_up', 2, current_date + 3, null)`;
      const removed = await ss.cleanupScreenshots(tx);
      const status = Object.fromEntries(await Promise.all(ids.map(async (id) => [id, (await shotRow(tx, id)).status])));
      assert.deepEqual(status, { "p4b-quiet": "removed", "p4b-social": "removed", "p4b-recent": "ok", "p4b-never": "ok", "p4b-interested": "ok", "p4b-notnow": "ok", "p4b-active": "ok", "p4b-draftonly": "ok" });
      assert.equal(removed, 2);
    });
  });

  test("Take again: a new picture replaces the 'removed' row", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-a" }]);
      await tx`insert into lead_screenshots (campaign_id, lead_id, jpeg, bytes, saved_at, status, reason, removed_at) values (${CID}, 'p4b-a', null, null, now(), 'removed', 'closed_60_days', now())`;
      await ss.saveScreenshot(tx, CID, "p4b-a", jpeg(800));
      const r = await shotRow(tx, "p4b-a"); assert.deepEqual([r.status, r.reason, r.removed_at], ["ok", null, null]);
    });
  });
});

// A fake Apify: no network. `items` are what the browser actor would return for the homepage and contact page of each site.
const page = (lead, html, shot, extra = {}) => ({ lead_id: lead, url: `https://${lead}.madeup-test.com/`, html, screenshot: shot, home: true, ...extra });
const GOOD = "<html><body><h1>Made-up Plumbing</h1><p>Call us 24/7. Book online.</p></body></html>";
function fakeApify(items, o = {}) {
  const calls = { start: 0, input: null };
  return { calls, start: async (input) => { calls.start++; calls.input = input; if (o.startError) throw Object.assign(new Error("x"), { code: o.startError }); return { runId: "run-1" }; },
    status: async () => ({ status: o.status ?? "SUCCEEDED", datasetId: "ds-1" }), items: async () => items };
}
const runJob = (tx, lines, apify, extra = {}) => rn.runOnce(tx, { by: "mac", kinds: ["browser_check"], out: (s) => lines.push(s), handlers: { browser_check: job.browserCheck({ apify, pollMs: 1, ...extra }) } });

describe("F42: the runner job browser_check", () => {
  test("saves a picture, or records why there is none, for every lead; reads pages with the browser detectors; counts only in the log", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-ok" }, { id: "p4b-noshot" }, { id: "p4b-dead" }, { id: "p4b-blocked" }, { id: "p4b-big" }, { id: "p4b-nosite", website: null },
        { id: "p4b-done", site_check: { needs_browser: false, via: "raw" } }]);
      const items = [
        page("p4b-ok", GOOD, jpeg(20_000)),
        page("p4b-noshot", GOOD, null, { screenshot_error: "Target closed" }),
        page("p4b-blocked", "<html><title>Just a moment...</title>Access denied</html>", null),
        page("p4b-big", GOOD, jpeg(70_000)),
      ];
      const j = await rj.enqueue(tx, { kind: "browser_check", payload: { campaign_id: CID } });
      const lines = [], apify = fakeApify(items);
      const res = await runJob(tx, lines, apify);
      assert.equal(res.status, "done");
      assert.equal(apify.calls.start, 1);
      const sites = apify.calls.input.startUrls.map((u) => u.userData.lead_id);
      for (const id of ["p4b-ok", "p4b-noshot", "p4b-dead", "p4b-blocked", "p4b-big"]) assert.ok(sites.includes(id), `${id} sent to the browser`);
      assert.ok(!sites.includes("p4b-done") && !sites.includes("p4b-nosite"), "a lead the plain check settled, and one with no website, are not sent");
      assert.equal((await shotRow(tx, "p4b-ok")).status, "ok");
      assert.deepEqual([(await shotRow(tx, "p4b-noshot")).reason], ["shot_failed"]);
      assert.deepEqual([(await shotRow(tx, "p4b-dead")).reason], ["site_did_not_load"]);
      assert.deepEqual([(await shotRow(tx, "p4b-blocked")).reason], ["blocked"]);
      assert.deepEqual([(await shotRow(tx, "p4b-big")).reason], ["too_big"]);
      assert.equal((await tx`select site_check->>'via' v from leads where id = 'p4b-ok'`)[0].v, "browser");
      assert.ok((await tx`select browser_checked_at from leads where id = 'p4b-ok'`)[0].browser_checked_at);
      assert.equal((await tx`select site_check->>'via' v from leads where id = 'p4b-dead'`)[0].v, "raw", "a site that did not load keeps its plain result");
      const ids = (await tx`select data->'browser_checked_ids' ids from campaign_jobs where campaign_id = ${CID} and kind = 'browser_check'`)[0].ids;
      assert.ok(ids.includes("p4b-ok"));
      const jr = (await tx`select * from runner_jobs where id = ${j.id}`)[0];
      assert.equal(jr.progress_total, 5); assert.equal(jr.progress_done, 5);
      for (const x of lines) assert.deepEqual(lg.leaks(x), [], x);
    });
  });

  test("batch 18 Dec, item 13: an email on the rendered page is saved; a saved or hand-cleared one is left alone", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-new", email: null }, { id: "p4b-has", email: "kept@madeup-test.com" }, { id: "p4b-cleared", email: null }]);
      await tx`update leads set email_source = 'manual' where id in ('p4b-has', 'p4b-cleared')`;
      const withMail = (who) => `<html><body><h1>Made-up Plumbing</h1><a href="mailto:${who}@madeup-found.com">Mail us</a></body></html>`;
      await rj.enqueue(tx, { kind: "browser_check", payload: { campaign_id: CID } });
      await runJob(tx, [], fakeApify([page("p4b-new", withMail("info"), jpeg(500)), page("p4b-has", withMail("other"), jpeg(500)), page("p4b-cleared", withMail("other"), jpeg(500))]));
      const by = Object.fromEntries((await tx`select id, email, email_source from leads where campaign_id = ${CID}`).map((r) => [r.id, [r.email, r.email_source]]));
      assert.deepEqual(by["p4b-new"], ["info@madeup-found.com", "site_check"]);
      assert.deepEqual(by["p4b-has"], ["kept@madeup-test.com", "manual"]);
      assert.deepEqual(by["p4b-cleared"], [null, "manual"]);
    });
  });

  test("resumable: a lead whose picture was saved since the job started is not sent again", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-1" }, { id: "p4b-2" }]);
      const j = await rj.enqueue(tx, { kind: "browser_check", payload: { campaign_id: CID } });
      await tx`update runner_jobs set created_at = now() - interval '1 hour' where id = ${j.id}`;
      await ss.saveScreenshot(tx, CID, "p4b-1", jpeg(700));
      const apify = fakeApify([page("p4b-2", GOOD, jpeg(700))]);
      await runJob(tx, [], apify);
      assert.deepEqual(apify.calls.input.startUrls.map((u) => u.userData.lead_id).filter((v, i, a) => a.indexOf(v) === i), ["p4b-2"]);
    });
  });

  test("the cap: a campaign's browser check limit (setting, default 25) counts leads already checked; a forced single lead ignores eligibility", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-1" }, { id: "p4b-2" }, { id: "p4b-3" }, { id: "p4b-forced", site_check: { needs_browser: false } }]);
      await tx`insert into campaign_jobs (campaign_id, kind, data) values (${CID}, 'browser_check', ${tx.json({ browser_checked_ids: ["x1", "x2"] })})`;
      const saved = (await tx`select data from outreach_settings where key = 'settings'`)[0];
      await tx`insert into outreach_settings (key, data) values ('settings', ${tx.json({ browser_check_cap: 3 })}) on conflict (key) do update set data = ${tx.json({ ...(saved?.data ?? {}), browser_check_cap: 3 })}`;
      await rj.enqueue(tx, { kind: "browser_check", payload: { campaign_id: CID } });
      const a1 = fakeApify([]); await runJob(tx, [], a1);
      assert.equal(new Set(a1.calls.input.startUrls.map((u) => u.userData.lead_id)).size, 1, "cap 3, two already checked: one lead room");
      await rj.enqueue(tx, { kind: "browser_check", payload: { campaign_id: CID, lead_id: "p4b-forced" } });
      const a2 = fakeApify([page("p4b-forced", GOOD, jpeg(500))]); await runJob(tx, [], a2);
      assert.deepEqual(new Set(a2.calls.input.startUrls.map((u) => u.userData.lead_id)), new Set(["p4b-forced"]));
    });
  });

  test("item 27: a lead the browser could not open is not paid for again by the campaign run, only by Try again", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-dead" }]);
      await rj.enqueue(tx, { kind: "browser_check", payload: { campaign_id: CID } });
      const a1 = fakeApify([]); await runJob(tx, [], a1);
      assert.equal(a1.calls.start, 1);
      await rj.enqueue(tx, { kind: "browser_check", payload: { campaign_id: CID } });
      const a2 = fakeApify([]); await runJob(tx, [], a2);
      assert.equal(a2.calls.start, 0, "not sent to the browser again");
      // All of this runs in one transaction, so one clock: age the first run's record, as it would be in real use.
      await tx`update lead_screenshots set saved_at = now() - interval '1 hour' where lead_id = 'p4b-dead'`;
      await rj.enqueue(tx, { kind: "browser_check", payload: { campaign_id: CID, lead_id: "p4b-dead" } });
      const a3 = fakeApify([]); await runJob(tx, [], a3);
      assert.equal(a3.calls.start, 1, "Try again still works");
    });
  });

  test("failures end with a short code and print nothing else: no Apify credit, key missing, run failed", async () => {
    need();
    await n.callWrite(async (tx) => {
      await seed(tx, [{ id: "p4b-1" }]);
      for (const [startError, status, code] of [["apify_no_credit", undefined, "apify_no_credit"], ["apify_token_missing", undefined, "apify_token_missing"], [undefined, "FAILED", "apify_run_failed"]]) {
        const j = await rj.enqueue(tx, { kind: "browser_check", payload: { campaign_id: CID, lead_id: "p4b-1" } });
        const lines = [];
        const res = await runJob(tx, lines, fakeApify([], { startError, status }));
        assert.equal(res.status, "failed", code);
        assert.equal((await tx`select error from runner_jobs where id = ${j.id}`)[0].error, code);
        for (const x of lines) assert.deepEqual(lg.leaks(x), [], x);
        await tx`delete from runner_jobs where id = ${j.id}`;
      }
    });
  });

  test("browser_check and screenshot_cleanup are allowed kinds; real Apify code reads only APIFY_TOKEN from the environment and never prints", async () => {
    need();
    assert.ok(ra.RUNNER_KINDS.includes("browser_check") && ra.RUNNER_KINDS.includes("screenshot_cleanup"));
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../../../runner/apify.ts", import.meta.url), "utf8");
    assert.ok(!/console\.|process\.stdout|process\.stderr/.test(src), "runner/apify.ts prints nothing");
    assert.ok(!/ALCANCE_MASTER_KEY/.test(src));
  });
});

describe("F42: the daily cleanup is queued by a runner start, at most once a day, with no timer", () => {
  test("ensureDailyCleanup queues one job, not a second within 24 hours, and the job removes pictures and prints counts only", async () => {
    need();
    await n.callWrite(async (tx) => {
      await tx`delete from runner_jobs where kind = 'screenshot_cleanup'`;
      assert.equal(await rj.ensureDailyCleanup(tx), true);
      assert.equal(await rj.ensureDailyCleanup(tx), false);
      await seed(tx, [{ id: "p4b-old", stop: "do_not_contact", dnc: daysAgo(100) }]);
      await ss.saveScreenshot(tx, CID, "p4b-old", jpeg(900));
      const lines = [];
      const res = await rn.runOnce(tx, { by: "mac", kinds: ["screenshot_cleanup"], out: (s) => lines.push(s), handlers: { screenshot_cleanup: (await import("../../../runner/jobs/cleanup.ts")).screenshotCleanup() } });
      assert.equal(res.status, "done");
      assert.equal((await shotRow(tx, "p4b-old")).status, "removed");
      for (const x of lines) assert.deepEqual(lg.leaks(x), [], x);
    });
  });
});
