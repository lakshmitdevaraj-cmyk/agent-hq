// P3 run K on Neon dev, every transaction rolled back: country profiles (Settings V1 blackout dates, V3 country profiles) and the
// daily cleanup (V9). The bad cases are shown refused. All names and dates are made up.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";

let n, co, cl, ac, pd, av, fm, em;
before(async () => {
  n = (await import("../equiv/new-path.mjs")).openNew("dev");
  co = await import("../../../netlify/functions/lib/sql/country.ts");
  cl = await import("../../../netlify/functions/lib/sql/cleanup.ts");
  ac = await import("../../../netlify/functions/lib/sql/access.ts");
  pd = await import("../../../netlify/functions/purge-daily.ts");
  av = await import("../../../netlify/functions/lib/sql/activity.ts");
  fm = await import("../../../netlify/functions/lib/sql/forms.ts");
  em = await import("../../../netlify/functions/lib/sql/emails.ts");
});
after(() => n?.close());

const act = (tx, action, p = {}) => co.runCountryAction(tx, action, p);
const refused = async (fn, status, re) => assert.rejects(fn, (e) => e.status === status && (!re || re.test(e.message)), `expected ${status} ${re ?? ""}`);
const us = async (tx) => (await act(tx, "outreach.country.list")).countries.find((c) => c.code === "US");
const nextDay = async (tx, d) => (await tx`select next_working_day(${d}::date, 'US')::text as d`)[0].d;

describe("country profiles", () => {
  test("list: the US profile with its holidays and blackout dates", async () => {
    await n.call(async (tx) => {
      const c = await us(tx);
      assert.ok(c);
      assert.match(c.send_window_start, /^\d\d:\d\d$/);
      assert.ok(Array.isArray(c.working_days) && c.holidays.length > 0 && c.blackout_dates.length > 0);
      assert.equal(typeof c.postal_address_required, "boolean");
    });
  });

  test("update: each field saved, read back, and the plan still works", async () => {
    await n.callWrite(async (tx) => {
      const c = await act(tx, "outreach.country.update", { code: "us", default_time_zone: "America/New_York", send_window_start: "07:30", send_window_end: "11:00", working_days: [5, 1, 2, 3, 4, 6],
        spelling: "en-GB", footer_signoff: "Made-up sign-off,", footer_signature: "Made-up Signature", opt_out_line: "Made-up opt-out wording.", postal_address_required: false, time_zones: { ZZ: "America/Denver" } });
      assert.equal(c.country.default_time_zone, "America/New_York");
      assert.equal(c.country.send_window_start, "07:30");
      assert.deepEqual(c.country.working_days, [1, 2, 3, 4, 5, 6]);
      assert.equal(c.country.postal_address_required, false);
      assert.equal(c.country.time_zones.ZZ, "America/Denver");
      assert.equal(await nextDay(tx, "2027-03-13"), "2027-03-13", "Saturday is a working day now");
    });
  });

  test("update: the bad cases are refused and change nothing", async () => {
    await n.callWrite(async (tx) => {
      const before = JSON.stringify(await us(tx));
      await refused(() => act(tx, "outreach.country.update", { code: "US", default_time_zone: "Mars/Olympus" }), 400, /time zone/);
      await refused(() => act(tx, "outreach.country.update", { code: "US", send_window_start: "11:00", send_window_end: "09:00" }), 400, /end after/);
      await refused(() => act(tx, "outreach.country.update", { code: "US", send_window_start: "8am" }), 400, /times like/);
      await refused(() => act(tx, "outreach.country.update", { code: "US", working_days: [] }), 400, /at least one day/);
      await refused(() => act(tx, "outreach.country.update", { code: "US", working_days: [1, 1, 9] }), 400, /each once/);
      await refused(() => act(tx, "outreach.country.update", { code: "US", spelling: "english" }), 400, /language tag/);
      await refused(() => act(tx, "outreach.country.update", { code: "US", postal_address_required: "yes" }), 400, /true or false/);
      await refused(() => act(tx, "outreach.country.update", { code: "US", footer_signoff: "" }), 400, /can't be empty/);
      await refused(() => act(tx, "outreach.country.update", { code: "US" }), 400, /Nothing to change/);
      await refused(() => act(tx, "outreach.country.update", { code: "XX", spelling: "en-US" }), 404, /No country profile/);
      assert.equal(JSON.stringify(await us(tx)), before, "nothing changed");
    });
  });

  test("blackout dates: added, skipped by next_working_day, removed; a bad range or date is refused", async () => {
    await n.callWrite(async (tx) => {
      assert.equal(await nextDay(tx, "2027-03-10"), "2027-03-10", "a plain Wednesday works");
      const a = await act(tx, "outreach.country.blackout.add", { starts_on: "2027-03-10", ends_on: "2027-03-11", note: "Made-up closure" });
      assert.equal(a.country, null, "no country: every country");
      assert.equal(await nextDay(tx, "2027-03-10"), "2027-03-12");
      assert.ok((await us(tx)).blackout_dates.some((b) => b.id === a.id && b.note === "Made-up closure"));
      await refused(() => act(tx, "outreach.country.blackout.add", { starts_on: "2027-03-12", ends_on: "2027-03-01" }), 400, /before the start/);
      await refused(() => act(tx, "outreach.country.blackout.add", { starts_on: "2027-02-30" }), 400, /date like/);
      await refused(() => act(tx, "outreach.country.blackout.add", { code: "XX", starts_on: "2027-03-12" }), 404);
      assert.deepEqual(await act(tx, "outreach.country.blackout.remove", { id: a.id }), { removed: true, id: a.id });
      assert.equal(await nextDay(tx, "2027-03-10"), "2027-03-10", "removed: Wednesday works again");
      await refused(() => act(tx, "outreach.country.blackout.remove", { id: a.id }), 404);
      const own = await act(tx, "outreach.country.blackout.add", { code: "US", starts_on: "2027-03-17" });
      assert.equal(own.country, "US");
      assert.equal(await nextDay(tx, "2027-03-17"), "2027-03-18");
    });
  });

  test("holidays: added, skipped by next_working_day, removed", async () => {
    await n.callWrite(async (tx) => {
      await act(tx, "outreach.country.holiday.add", { code: "US", day: "2027-03-24", name: "Made-up holiday" });
      assert.equal(await nextDay(tx, "2027-03-24"), "2027-03-25");
      assert.ok((await us(tx)).holidays.some((h) => h.day === "2027-03-24" && h.name === "Made-up holiday"));
      await act(tx, "outreach.country.holiday.remove", { code: "US", day: "2027-03-24" });
      assert.equal(await nextDay(tx, "2027-03-24"), "2027-03-24");
      await refused(() => act(tx, "outreach.country.holiday.remove", { code: "US", day: "2027-03-24" }), 404);
    });
  });

  test("who may: any key may look, only the master key may change (the bad cases, refused)", () => {
    const key = (scope) => ({ kind: "agent", agent_id: "a1", sign_in_name: "made-up", scope });
    for (const scope of ["read", "drafts", "send"]) {
      assert.equal(ac.scopeRefusal(key(scope), "outreach.country.list", {}), null);
      for (const a of ["update", "blackout.add", "blackout.remove", "holiday.add", "holiday.remove"]) assert.equal(ac.scopeRefusal(key(scope), `outreach.country.${a}`, {})?.code, "scope", `${scope} key, ${a}`);
    }
    assert.equal(ac.scopeRefusal({ kind: "master", scope: "full" }, "outreach.country.update", {}), null);
  });
});

describe("the daily cleanup", () => {
  const AS_OF = new Date("2026-12-05T03:30:00.000Z");
  const ago = (days) => new Date(AS_OF.getTime() - days * 86400000 - 3600000).toISOString(); // an hour past the line

  async function seed(tx) {
    for (const [id, days] of [["rkc-old", 31], ["rkc-new", 29]]) {
      await tx`insert into webhook_events (id, blob_key, webhook_id, received_at) values (${`wh-${id}`}, ${`wh-${id}`}, 'rkc-hook', ${ago(days)}::timestamptz)`;
      await tx`insert into activity (id, blob_key, category, summary, details, created_at) values (${`wr-${id}`}, ${`wr-${id}`}, 'system', 'Webhook "rkc" received an event', ${tx.json({ event_id: "e1" })}, ${ago(days)}::timestamptz)`;
    }
    for (const [id, days] of [["rkc-sys-old", 91], ["rkc-sys-new", 89]]) await tx`insert into activity (id, blob_key, category, summary, details, created_at) values (${id}, ${id}, 'system', 'Made-up system note', null, ${ago(days)}::timestamptz)`;
    for (const [id, cat] of [["rkc-mail", "email"], ["rkc-outreach", "outreach"]]) await tx`insert into activity (id, blob_key, category, summary, details, created_at) values (${id}, ${id}, ${cat}, 'Made-up history entry', null, ${ago(900)}::timestamptz)`;
  }
  const have = async (tx, table, ids) => (await tx.unsafe(`select id from ${table} where id = any($1)`, [ids])).map((r) => r.id).sort();

  test("on fixture dates it deletes exactly the old rows, keeps the rest, and records the result", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      // Item 20 (18 Dec): agent drafting lines go after 90 days too.
      for (const [id, days] of [["rkc-draft-old", 91], ["rkc-draft-new", 89]]) await tx`insert into activity (id, blob_key, category, summary, details, created_at) values (${id}, ${id}, 'content', 'Agent drafted an email for Made-up', null, ${ago(days)}::timestamptz)`;
      const old = async (sql) => Number((await tx.unsafe(sql, [AS_OF.toISOString()]))[0].n);
      const expect = {
        webhook_events: await old("select count(*) n from webhook_events where received_at < $1::timestamptz - interval '30 days'"),
        activity_webhook_received: await old("select count(*) n from activity where category = 'system' and summary like 'Webhook \"%\" received an event' and details ? 'event_id' and created_at < $1::timestamptz - interval '30 days'"),
        activity_system: await old("select count(*) n from activity where category = 'system' and not (summary like 'Webhook \"%\" received an event' and details ? 'event_id') and created_at < $1::timestamptz - interval '90 days'"),
        activity_drafting: await old("select count(*) n from activity where category = 'content' and (summary like 'Agent drafted an email %' or summary like 'Agent rewrote the draft %') and created_at < $1::timestamptz - interval '90 days'"),
      };
      assert.ok(expect.webhook_events >= 1 && expect.activity_webhook_received >= 1 && expect.activity_system >= 1 && expect.activity_drafting >= 1, "the fixture has old rows of each kind");
      const r = await cl.runCleanup(tx, AS_OF);
      assert.deepEqual(r.removed, expect, "exactly the old rows of each kind");
      assert.equal(r.total, expect.webhook_events + expect.activity_webhook_received + expect.activity_system + expect.activity_drafting);
      assert.equal(r.at, AS_OF.toISOString());
      assert.deepEqual(await have(tx, "webhook_events", ["wh-rkc-old", "wh-rkc-new"]), ["wh-rkc-new"]);
      assert.deepEqual(await have(tx, "activity", ["wr-rkc-old", "wr-rkc-new", "rkc-sys-old", "rkc-sys-new", "rkc-mail", "rkc-outreach"]), ["rkc-mail", "rkc-outreach", "rkc-sys-new", "wr-rkc-new"],
        "history of outreach and email is kept forever; a system entry 89 days old and a webhook entry 29 days old stay");
      assert.deepEqual(await have(tx, "activity", ["rkc-draft-old", "rkc-draft-new"]), ["rkc-draft-new"]);
      assert.deepEqual(await cl.lastCleanup(tx), r, "recorded");
      assert.deepEqual((await cl.runCleanupAction(tx, "outreach.cleanup.last")).last, r);
    });
  });

  test("a second run on the same day removes nothing and records that", async () => {
    await n.callWrite(async (tx) => {
      await seed(tx);
      await cl.runCleanup(tx, AS_OF);
      const again = await cl.runCleanup(tx, AS_OF);
      assert.equal(again.total, 0);
      assert.deepEqual((await cl.lastCleanup(tx)).removed, { webhook_events: 0, activity_webhook_received: 0, activity_system: 0, activity_drafting: 0 });
    });
  });

  test("before any run there is no 'last cleanup'; the scheduled function does nothing off the SQL backend", async () => {
    await n.callWrite(async (tx) => {
      await tx`delete from outreach_settings where key = 'last_cleanup'`;
      assert.equal(await cl.lastCleanup(tx), null);
    });
    const r = await pd.purgeDaily({}, AS_OF);
    assert.equal(r.statusCode, 200);
    assert.match(r.body, /skipped/);
    assert.equal((await pd.purgeDaily({ DATA_BACKEND: "blobs" }, AS_OF)).body.includes("skipped"), true);
  });

  test("a read-only key may look at the last cleanup; nothing in it is a write", () => {
    assert.equal(ac.actionClass("outreach.cleanup.last"), "read");
  });
});

describe("History: filters and search (V9)", () => {
  const log = (tx, id, category, summary, at, details = null) => tx`insert into activity (id, blob_key, category, summary, details, created_at) values (${id}, ${id}, ${category}, ${summary}, ${details === null ? null : tx.json(details)}, ${at}::timestamptz)`;
  const list = (tx, p) => av.runActivityAction(tx, "activity.list", { limit: 500, ...p }, { newId: () => "x", agentId: null });
  const mine = (rows) => rows.filter((r) => String(r.id).startsWith("rkh-")).map((r) => r.id).sort();

  test("type, campaign, date range and search each narrow the list; together they narrow it further", async () => {
    await n.callWrite(async (tx) => {
      await log(tx, "rkh-1", "email", "Made-up note about rkhfind", "2027-02-01T10:00:00Z", { campaign_id: "rkh-c1" });
      await log(tx, "rkh-2", "email", "Another made-up note", "2027-02-02T10:00:00Z", { campaign_id: "rkh-c2" });
      await log(tx, "rkh-3", "system", "Made-up rkhfind 100%_x", "2027-02-03T23:59:00Z");
      await log(tx, "rkh-4", "system", "Plain made-up entry", "2027-02-04T00:00:00Z");
      assert.deepEqual(mine(await list(tx, { category: "system", from: "2027-02-01", to: "2027-02-28" })), ["rkh-3", "rkh-4"]);
      assert.deepEqual(mine(await list(tx, { campaign_id: "rkh-c1", from: "2027-02-01", to: "2027-02-28" })), ["rkh-1"]);
      assert.deepEqual(mine(await list(tx, { search: "RKHFIND", from: "2027-02-01", to: "2027-02-28" })), ["rkh-1", "rkh-3"], "search ignores capitals");
      assert.deepEqual(mine(await list(tx, { search: "100%_x", from: "2027-02-01", to: "2027-02-28" })), ["rkh-3"], "% and _ are plain characters");
      assert.deepEqual(mine(await list(tx, { from: "2027-02-03", to: "2027-02-03" })), ["rkh-3"], "to is the end of that day: 23:59 is in, midnight after is out");
      assert.deepEqual(mine(await list(tx, { from: "2027-02-04" })), ["rkh-4"].filter(() => true));
      assert.deepEqual(mine(await list(tx, { category: "email", search: "rkhfind", from: "2027-02-01", to: "2027-02-28" })), ["rkh-1"]);
      await refused(() => list(tx, { from: "last week" }), 400, /from must be a date/);
      await refused(() => list(tx, { to: "2027-13-01" }), 400, /to must be a date/);
    });
  });
});

describe("Forms: submissions search and paging (V5)", () => {
  test("search looks in what was written, offset pages, with_total counts; the plain call still answers the old list", async () => {
    await n.callWrite(async (tx) => {
      await tx`insert into lead_forms (slug, title) values ('rkf-form', 'Made-up form')`;
      const cols = (await tx`select column_name from information_schema.columns where table_name = 'form_submissions'`).map((r) => r.column_name);
      assert.ok(cols.includes("data") && cols.includes("form_slug"));
      for (let i = 1; i <= 5; i++) {
        await tx`insert into form_submissions (id, form_slug, data, spam, received_at) values (${`rkf-${i}`}, 'rkf-form', ${tx.json({ note: i % 2 ? `odd made-up ${i}` : `even made-up ${i}` })}, false, ${`2027-01-0${i}T10:00:00Z`}::timestamptz)`;
      }
      const run = (p) => fm.runFormAction(tx, "form.submissions", { slug: "rkf-form", ...p }, {});
      const all = await run({});
      assert.ok(Array.isArray(all) && all.length === 5, "the old answer is a plain list");
      const page = await run({ limit: 2, offset: 2, with_total: true });
      assert.equal(page.total, 5);
      assert.deepEqual(page.rows.map((r) => r.id), ["rkf-3", "rkf-2"], "newest first, third and fourth");
      const odd = await run({ search: "ODD made", with_total: true });
      assert.equal(odd.total, 3);
      assert.deepEqual(odd.rows.map((r) => r.id), ["rkf-5", "rkf-3", "rkf-1"]);
      assert.equal((await run({ search: "no such words", with_total: true })).total, 0);
    });
  });
});

describe("Email footer: a preview that works with no email yet (V2)", () => {
  const put = (tx, data) => tx`insert into outreach_settings (key, data) values ('settings', ${tx.json(data)}) on conflict (key) do update set data = excluded.data`;
  test("sample: true gives the footer on a sample message, with the postal address when one is saved", async () => {
    await n.callWrite(async (tx) => {
      await put(tx, { postal_address: "1 Made-up Street, Fakeville, ZZ 00000", default_sender_name: "Made-up Sender" });
      const r = await em.footerPreview(tx, { sample: true });
      assert.ok(r.footer_text.length > 20);
      assert.match(r.footer_text, /1 Made-up Street/);
      assert.equal(r.postal_address_missing, undefined);
    });
  });
  test("with no postal address saved it says so (the US profile requires one)", async () => {
    await n.callWrite(async (tx) => {
      await put(tx, { postal_address: "" });
      await tx`update country_profiles set postal_address_required = true where code = 'US'`;
      const r = await em.footerPreview(tx, { sample: true });
      assert.equal(r.postal_address_missing, true);
      assert.match(r.warning, /postal address/);
    });
  });
  test("without sample nothing changed: no ids is still refused, an unknown email still 404", async () => {
    await n.callWrite(async (tx) => {
      await refused(() => em.footerPreview(tx, {}), 400, /campaign_id and email_id required/);
      await refused(() => em.footerPreview(tx, { campaign_id: "rkx-none", email_id: "rkx-none" }), 404, /email not found/);
    });
  });
});
