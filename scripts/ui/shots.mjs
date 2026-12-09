// Screen proof against the local app (scripts/ui/dev-app.mjs): screenshots at 1280×800 (and 768) in light and dark,
// the font each screen really draws with, every font file asked for, sideways overflow, and how long data takes.
// Uses the installed Chrome over its DevTools protocol; no package. Screenshots show real `dev` data, so the output
// folder must be outside the repository. Only numbers are printed.
//
//   node scripts/ui/shots.mjs <outDir> <keyFile> <name=/path> [...]
//   node scripts/ui/shots.mjs <outDir> <keyFile> --keystep
//   node scripts/ui/shots.mjs <outDir> <keyFile> --search <text>
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const BASE = "http://localhost:8888";
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const [outDir, keyFile, ...rest] = process.argv.slice(2);
if (!outDir || !keyFile || !rest.length) throw new Error("usage: shots.mjs <outDir> <keyFile> <name=/path | --keystep | --search text>");
const repo = fileURLToPath(new URL("../../", import.meta.url));
if (resolve(outDir).startsWith(repo)) throw new Error("screenshots show real data: choose a folder outside the repository");
mkdirSync(outDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), "alcance-shots-"));
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--hide-scrollbars", "about:blank"], { stdio: "ignore" });

async function port() {
  for (let i = 0; i < 100; i++) {
    try { return readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; } catch { await sleep(100); }
  }
  throw new Error("Chrome did not start");
}

/** One tab with its own storage. `key` null = a browser that has never signed in. */
async function tab(debugPort, { key, theme = "light", width = 1280, fake = false }) {
  const target = await (await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const waiting = new Map();
  const log = { fonts: new Set(), api: [], errors: 0 };
  const open = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { waiting.get(m.id)?.(m); waiting.delete(m.id); return; }
    const p = m.params;
    if (m.method === "Network.requestWillBeSent") {
      const url = p.request.url;
      if (/fonts\.(googleapis|gstatic)\.com/.test(url)) log.fonts.add(url);
      if (url.includes("/api/command")) {
        const entry = { action: JSON.parse(p.request.postData ?? "{}").action, start: Date.now(), end: 0, status: 0 };
        open.set(p.requestId, entry);
        log.api.push(entry);
      }
    }
    if (m.method === "Network.responseReceived" && open.has(p.requestId)) open.get(p.requestId).status = p.response.status;
    if ((m.method === "Network.loadingFinished" || m.method === "Network.loadingFailed") && open.has(p.requestId)) open.get(p.requestId).end = Date.now();
    if (m.method === "Runtime.exceptionThrown") log.errors++;
  };
  const send = (method, params = {}) => new Promise((r, j) => {
    waiting.set(++id, (m) => (m.error ? j(new Error(`${method}: ${m.error.message}`)) : r(m.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
  const run = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value;
  for (const domain of ["Page", "Network", "Runtime", "DOM", "CSS"]) await send(`${domain}.enable`);
  await send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false });
  // A fresh origin-wide storage for every tab: the tabs share one profile.
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `if (!sessionStorage.getItem("shots")) { localStorage.clear(); sessionStorage.setItem("shots","1");
      ${key ? `localStorage.setItem("agent_hq_api_key", ${JSON.stringify(key)});` : ""}
      localStorage.setItem("alcance_theme", ${JSON.stringify(theme)});
      for (const [k, v] of Object.entries(${process.env.SHOTS_STORE || "{}"})) localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v)); }`,
  });

  // --calls: a fake clock for the page's long timers (intervals, timeouts of 5 s or more) and a switchable tab visibility, so ten minutes
  // pass in a moment. Short timeouts (debounces, animations) stay real.
  if (fake) await send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    let off = 0, hidden = false, next = 1000000; const real = { st: window.setTimeout.bind(window), si: window.setInterval.bind(window), ct: window.clearTimeout.bind(window), ci: window.clearInterval.bind(window), now: Date.now.bind(Date) };
    const timers = new Map(); const now = () => real.now() + off;
    Date.now = now;
    window.setInterval = (fn, ms = 0, ...a) => { const id = next++; timers.set(id, { fn, ms, at: now() + ms, every: true, a }); return id; };
    window.setTimeout = (fn, ms = 0, ...a) => { if (ms < 5000) return real.st(fn, ms, ...a); const id = next++; timers.set(id, { fn, ms, at: now() + ms, every: false, a }); return id; };
    window.clearInterval = (id) => { if (!timers.delete(id)) real.ci(id); };
    window.clearTimeout = (id) => { if (!timers.delete(id)) real.ct(id); };
    Object.defineProperty(document, "hidden", { get: () => hidden });
    Object.defineProperty(document, "visibilityState", { get: () => (hidden ? "hidden" : "visible") });
    window.__fake = {
      timers: () => timers.size,
      setHidden(h) { hidden = h; document.dispatchEvent(new Event("visibilitychange")); if (!h) window.dispatchEvent(new Event("focus")); },
      async advance(ms) { const end = now() + ms; for (;;) { let due = null; for (const [id, t] of timers) if (t.at <= end && (!due || t.at < due[1].at)) due = [id, t]; if (!due) break; const [id, t] = due; off += Math.max(0, t.at - now()); if (t.every) t.at += t.ms; else timers.delete(id); try { t.fn(...t.a); } catch {} await new Promise((r) => real.st(r, 0)); } off += Math.max(0, end - now()); },
    };
  })()` });

  /** Waits until no data call has been open for 1.5 s; returns ms from `since` to the last answer. */
  async function settled(since) {
    let quietFrom = Date.now();
    while (Date.now() - since < 90_000) {
      if (log.api.some((a) => !a.end)) quietFrom = Date.now();
      if (Date.now() - quietFrom > 1500 && Date.now() - since > 2500) break;
      await sleep(100);
    }
    const ends = log.api.filter((a) => a.start >= since && a.end).map((a) => a.end);
    return ends.length ? Math.max(...ends) - since : null;
  }
  async function go(path) {
    const since = Date.now();
    await send("Page.navigate", { url: BASE + path });
    return settled(since);
  }
  async function shot(name) {
    // A screen with tabs: bring the tab bar to the top so the tab's content is in the picture.
    // SHOTS_NOTABS=1: leave the scroll where SHOTS_EVAL put it (the job line sits above the tab bar).
    if (!process.env.SHOTS_NOTABS) await send("Runtime.evaluate", { expression: `(document.querySelector('[role=tablist]')?.scrollIntoView({ block: 'start' }), 0)` });
    await sleep(300);
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(outDir, `${name}.png`), Buffer.from(data, "base64"));
  }
  /** The fonts Chrome actually drew the first match with (not what the CSS asked for). */
  async function drawnWith(selector) {
    const { root } = await send("DOM.getDocument", { depth: -1 });
    const { nodeId } = await send("DOM.querySelector", { nodeId: root.nodeId, selector });
    if (!nodeId) return null;
    const { fonts } = await send("CSS.getPlatformFontsForNode", { nodeId });
    return fonts.map((f) => `${f.familyName}${f.isCustomFont ? "" : " (system)"}`).join(", ");
  }
  return { send, run, go, shot, settled, drawnWith, log, close: () => ws.close() };
}

const families = (urls) => [...new Set([...urls].flatMap((u) => (u.includes("googleapis") ? [...new URL(u).searchParams.getAll("family")].map((f) => f.split(":")[0]) : [u.split("/s/")[1]?.split("/")[0]])))].filter(Boolean);
const type = (selector, text) => `(() => { const el = document.querySelector(${JSON.stringify(selector)});
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, ${JSON.stringify(text)});
  el.dispatchEvent(new Event("input", { bubbles: true })); el.focus(); })()`;

try {
  const debugPort = await port();
  const key = readFileSync(keyFile, "utf8").trim();

  if (rest[0] === "--keystep") {
    for (const theme of ["light", "dark"]) {
      const t = await tab(debugPort, { key: null, theme });
      await t.go("/");
      await sleep(4000);
      await t.shot(`keystep-${theme}`);
      const sent = t.log.api.map((a) => `${a.action}:${a.status}`);
      const errorsShown = await t.run(`[...document.querySelectorAll("[class*=text-red], [role=alert]")].length`);
      console.log(`keystep ${theme}: calls sent while the step is open: [${sent.join(", ")}]; error texts on screen: ${errorsShown}; exceptions: ${t.log.errors}`);
      await t.run(type("input[type=password]", "not-the-key"));
      await t.run(`document.querySelector("form button[type=submit]").click()`);
      await sleep(5000);
      console.log(`  wrong key: refused message shown=${await t.run(`document.body.innerText.includes("not accepted")`)}, saved=${await t.run(`localStorage.getItem("agent_hq_api_key") !== null`)}, calls now: [${t.log.api.map((a) => `${a.action}:${a.status}`).join(", ")}]`);
      await t.shot(`keystep-wrong-key-${theme}`);
      t.close();
    }
  } else if (rest[0] === "--calls") {
    // Calls per page: on open, while idle for 10 minutes (fake clock), and when the tab is shown again after 10 minutes away.
    const tally = (list) => { const m = {}; for (const a of list) m[a.action] = (m[a.action] ?? 0) + 1; return Object.entries(m).map(([k, v]) => `${k}${v > 1 ? "×" + v : ""}`).join(", ") || "none"; };
    for (const spec of rest.slice(1)) {
      const [name, path] = [spec.slice(0, spec.indexOf("=")), spec.slice(spec.indexOf("=") + 1)];
      const t = await tab(debugPort, { key, fake: true });
      await t.go(path);
      for (let w = Date.now(); !t.log.api.length && Date.now() - w < 40_000;) await sleep(200); // a slow first load must not read as "0 calls"
      await t.settled(Date.now());
      if (!t.log.api.length) console.log(`  (no calls: page shows "${(await t.run('document.body.innerText')).replace(/\s+/g, ' ').slice(0, 120)}")`);
      const open = t.log.api.length, openList = t.log.api.slice();
      const timers = await t.run(`window.__fake.timers()`);
      await t.run(`window.__fake.advance(600000)`);
      await sleep(2500);
      const idle = t.log.api.length - open, idleList = t.log.api.slice(open);
      const mark = t.log.api.length;
      await t.run(`window.__fake.setHidden(true)`);
      await t.run(`window.__fake.advance(600000)`);
      await sleep(1500);
      const hiddenCalls = t.log.api.length - mark;
      const m2 = t.log.api.length;
      await t.run(`window.__fake.setHidden(false)`);
      await sleep(3000);
      const back = t.log.api.slice(m2);
      console.log(`${name}: open ${open} [${tally(openList)}]; long timers ${timers}; idle 10 min ${idle} [${tally(idleList)}]; away 10 min ${hiddenCalls}; tab shown again ${back.length} [${tally(back)}]; exceptions ${t.log.errors}`);
      t.close();
    }
  } else if (rest[0] === "--nav") {
    // F28: move between pages with the menu and back again. Prints the calls each move makes and whether the page already had its content 60 ms after the click.
    const tally = (list) => { const m = {}; for (const a of list) m[a.action] = (m[a.action] ?? 0) + 1; return Object.entries(m).map(([k, v]) => `${k}${v > 1 ? "×" + v : ""}`).join(", ") || "none"; };
    const t = await tab(debugPort, { key, fake: true });
    const paths = rest.slice(1);
    await t.go(paths[0]);
    for (let w = Date.now(); !t.log.api.length && Date.now() - w < 40_000;) await sleep(200);
    await t.settled(Date.now());
    console.log(`open ${paths[0]}: ${t.log.api.length} call(s) [${tally(t.log.api)}]`);
    for (const to of [...paths.slice(1), paths[0]]) {
      const mark = t.log.api.length;
      await t.run(`document.querySelector('a[href="${to}"]')?.click()`);
      await sleep(60);
      const early = await t.run(`document.body.innerText.length`);
      const loadingText = await t.run(`/Loading/.test(document.body.innerText)`);
      await t.settled(Date.now());
      console.log(`  → ${to}: ${t.log.api.length - mark} call(s) [${tally(t.log.api.slice(mark))}]; 60 ms after the click: ${loadingText ? "still says Loading" : "content already there"}`);
    }
    t.close();
  } else if (rest[0] === "--search") {
    for (const theme of ["light", "dark"]) {
      const t = await tab(debugPort, { key, theme });
      await t.go("/");
      const before = t.log.api.length;
      const since = Date.now();
      for (let i = 1; i <= rest[1].length; i++) { await t.run(type('input[aria-label="Search all leads and campaigns"]', rest[1].slice(0, i))); await sleep(80); }
      await sleep(400);
      const ms = await t.settled(since);
      const calls = t.log.api.slice(before).filter((a) => a.action === "outreach.search").length;
      const options = await t.run(`document.querySelectorAll("[role=option]").length`);
      await t.shot(`search-${theme}`);
      console.log(`search ${theme}: typed ${rest[1].length} letters, outreach.search calls ${calls}, results ${options}, shown after ${ms} ms (includes the 300 ms delay)`);
      if (options) {
        const opened = Date.now();
        await t.run(`document.querySelector("[role=option]").click()`);
        await t.settled(opened);
        console.log(`  first result opens ${await t.run(`location.pathname + (location.search ? "?lead=…" : "")`)}; side panel open=${await t.run(`!!document.querySelector("[role=dialog] aside")`)}`);
        await t.shot(`search-opened-${theme}`);
      }
      t.close();
    }
  } else {
    for (const spec of rest) {
      const [name, path] = [spec.slice(0, spec.indexOf("=")), spec.slice(spec.indexOf("=") + 1)];
      for (const [label, theme, width] of [["light", "light", 1280], ["dark", "dark", 1280], ["768", "light", 768], ["768-dark", "dark", 768]]) {
        const t = await tab(debugPort, { key, theme, width });
        const ms = await t.go(path);
        await sleep(500);
        // A first-visit pop-up (the key wizard) hides the screen: close it, as Esc does.
        if (!path.includes("lead=")) for (const type of ["keyDown", "keyUp"]) await t.send("Input.dispatchKeyEvent", { type, key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        await sleep(400);
        // SHOTS_PRE="js": run it in the page before any click (a native confirm() that blocks the screenshot, say: SHOTS_PRE="window.confirm = () => true").
        if (process.env.SHOTS_PRE) await t.run(process.env.SHOTS_PRE);
        // SHOTS_CLICK="More filters": press the button with that text before the picture (a filter panel, say).
        // Several buttons in a row: SHOTS_CLICK="Social media|Coming up".
        if (process.env.SHOTS_CLICK) for (const text of process.env.SHOTS_CLICK.split("|")) { await t.run(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}))?.click()`); await sleep(600); }
        // SHOTS_MOUSE="css selector": a real mouse click (with user activation) on the first match, then SHOTS_EVAL_AFTER is printed.
        if (process.env.SHOTS_MOUSE) {
          const r = await t.run(`(() => { const b = document.querySelector(${JSON.stringify(process.env.SHOTS_MOUSE)}).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; })()`);
          await t.send("Browser.grantPermissions", { permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"], origin: BASE }).catch(() => undefined);
          for (const type of ["mousePressed", "mouseReleased"]) await t.send("Input.dispatchMouseEvent", { type, x: r[0], y: r[1], button: "left", clickCount: 1 });
          await sleep(500);
          console.log(`  mouse click -> ${JSON.stringify(await t.run(process.env.SHOTS_EVAL_AFTER || "null"))}`);
        }
        // SHOTS_EVAL="js": run it in the page before the picture and print what it returns (a click that is then read back, say).
        if (process.env.SHOTS_EVAL) { const v = await t.run(process.env.SHOTS_EVAL); await sleep(500); console.log(`  eval: ${JSON.stringify(v)} -> after: ${JSON.stringify(await t.run(process.env.SHOTS_EVAL_AFTER || "null"))}`); }
        // SHOTS_TYPE="text": type it into the first text box (a reply, say); SHOTS_CLICK2="Send reply": buttons pressed after typing.
        if (process.env.SHOTS_TYPE) {
          await t.run(`(() => { const el = document.querySelector("textarea"); if (!el) return; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, ${JSON.stringify(process.env.SHOTS_TYPE)}); el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
          await sleep(300);
        }
        if (process.env.SHOTS_CLICK2) for (const text of process.env.SHOTS_CLICK2.split("|")) { await t.run(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}))?.click()`); await sleep(1500); }
        // SHOTS_SCROLL="Bounces": scroll the heading with that text to the top before the picture.
        if (process.env.SHOTS_SCROLL) { await t.run(`[...document.querySelectorAll("h2,h3")].find((h) => h.textContent.trim().startsWith(${JSON.stringify(process.env.SHOTS_SCROLL)}))?.scrollIntoView({ block: "start" })`); await sleep(400); }
        // SHOTS_VIEW="Send reply": scroll the first button with that text into the middle of the picture.
        if (process.env.SHOTS_VIEW) { await t.run(`[...document.querySelectorAll("button")].findLast((b) => b.textContent.trim().startsWith(${JSON.stringify(process.env.SHOTS_VIEW)}))?.scrollIntoView({ block: "center" })`); await sleep(400); }
        await t.shot(`${name}-${label}`);
        if (process.env.SHOTS_CALLS) console.log("  calls (ms from start): " + t.log.api.map((a) => `${a.action} ${a.end ? a.end - a.start : "?"}`).join(", "));
        const overflow = await t.run(`document.documentElement.scrollWidth - window.innerWidth`);
        const demo = await t.run(`/\\bdemo\\b/i.test(document.body.innerText)`); // run K: no "demo" text left
        const failed = t.log.api.filter((a) => a.status >= 400).map((a) => `${a.action}:${a.status}`);
        console.log(`${name} ${label}: data ${ms} ms, ${t.log.api.length} call(s)${failed.length ? ` FAILED [${failed.join(", ")}]` : ""}, sideways overflow ${overflow}px, demo text ${demo}, exceptions ${t.log.errors}; title font [${await t.drawnWith("h1")}], menu font [${await t.drawnWith("nav a span")}], fonts requested [${families(t.log.fonts).join(", ")}], tab title "${await t.run("document.title")}"`);
        t.close();
      }
    }
  }
} finally {
  chrome.kill();
  await sleep(500);
  rmSync(profile, { recursive: true, force: true });
}
