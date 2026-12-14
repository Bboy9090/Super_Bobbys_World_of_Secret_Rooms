// Arcade metadata quarantine regression. Real Chromium, sandbox enabled.
// Storage faults are injected only through Storage.prototype overrides in each test context.
const fs = require("fs");
const path = require("path");
const http = require("http");
const { chromium } = require("playwright");

const bin = process.env.CHROME_BIN;
if (!bin || !fs.existsSync(bin)) throw Error("Set CHROME_BIN to an installed Chrome/Chromium binary");
const root = path.resolve(process.env.GAME_ROOT || path.join(__dirname, ".."));
const metaKey = "bobbys-house-hidden-doors:seekmeta:v1";
const prefix = metaKey + ":unreadable:";
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".glb": "model/gltf-binary", ".json": "application/json" };
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = path.join(root, urlPath === "/" ? "index.html" : urlPath);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/index.html?motion=reduce`;
  const browser = await chromium.launch({ executablePath: bin, headless: true, chromiumSandbox: true });
  const checks = [];
  const check = (name, ok, detail) => { checks.push(ok); console.log((ok ? "PASS " : "FAIL ") + name + " " + JSON.stringify(detail ?? "")); };
  const errors = [];

  // Storage fault helper. Each mode is a single named fault applied before the page loads.
  const faultInit = (mode) => {
    if (!mode) return undefined;
    return `(() => {
      const M = ${JSON.stringify(metaKey)}, P = ${JSON.stringify(prefix)};
      const realGet = Storage.prototype.getItem, realSet = Storage.prototype.setItem;
      const quota = () => new DOMException("full", "QuotaExceededError");
      Storage.prototype.getItem = function (k) {
        if (${JSON.stringify(mode)} === "read-denied" && k === M) throw new DOMException("denied", "SecurityError");
        return realGet.call(this, k);
      };
      Storage.prototype.setItem = function (k, v) {
        if (${JSON.stringify(mode)} === "quota-prefix" && k.startsWith(P)) throw quota();
        if (${JSON.stringify(mode)} === "quota-save" && k === M) throw quota();
        if (${JSON.stringify(mode)} === "drop-prefix" && k.startsWith(P)) return;
        return realSet.call(this, k, v);
      };
    })();`;
  };

  // Opens a fresh context. seed: key/value pairs written before the first load.
  async function open({ seed = {}, fault = null } = {}) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    const init = faultInit(fault);
    if (init) await context.addInitScript(init);
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url, { waitUntil: "load" });
    await page.evaluate((pairs) => { for (const [k, v] of pairs) localStorage.setItem(k, v); }, Object.entries(seed));
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
    return { context, page };
  }
  const notice = (page) => page.evaluate(() => { const el = document.querySelector("#meta-notice"); return el ? { hidden: el.hidden, text: el.textContent } : { missing: true }; });
  const stored = (page, key) => page.evaluate((k) => localStorage.getItem(k), key);
  const allPrefixKeys = (page) => page.evaluate((p) => Object.keys(localStorage).filter((k) => k.startsWith(p)).sort(), prefix);
  const award = (page) => page.locator(".hidden-obj:not(.locked-obj):not(.found-obj)").first().click({ force: true }).then(() => page.waitForTimeout(150));

  // Q1 single corruption is preserved under a fresh quarantine key; original untouched by load.
  {
    const { context, page } = await open({ seed: { [metaKey]: "{bad-1" } });
    const n = await notice(page);
    check("Q1 corrupt record is preserved under the first free key", (await stored(page, prefix + "1")) === "{bad-1", await allPrefixKeys(page));
    check("Q1 notice names the preserved key", n.hidden === false && n.text.includes(prefix + "1"), n);
    check("Q1 original is not removed by loading", (await stored(page, metaKey)) === "{bad-1", await stored(page, metaKey));
    await context.close();
  }

  // Q2 successive corruption never overwrites an existing quarantined record.
  {
    const { context, page } = await open({ seed: { [prefix + "1"]: "EXISTING-RECORD", [metaKey]: "{bad-2" } });
    check("Q2 existing quarantine record is not overwritten", (await stored(page, prefix + "1")) === "EXISTING-RECORD", await stored(page, prefix + "1"));
    check("Q2 new corruption goes to the next free key", (await stored(page, prefix + "2")) === "{bad-2", await allPrefixKeys(page));
    await context.close();
  }

  // Q3 quarantine write denied (quota): original kept, saves refused, notice persists.
  {
    const { context, page } = await open({ seed: { [metaKey]: "{bad-3" }, fault: "quota-prefix" });
    const n = await notice(page);
    check("Q3 failed preservation notice says it could not be preserved", n.hidden === false && /could not be preserved/.test(n.text) && /storage is full/.test(n.text), n);
    check("Q3 failed preservation keeps the original record", (await stored(page, metaKey)) === "{bad-3", await stored(page, metaKey));
    check("Q3 failed preservation creates no quarantine key", (await allPrefixKeys(page)).length === 0, await allPrefixKeys(page));
    await award(page);
    const after = await notice(page);
    check("Q3 save is refused while the original is unprotected", /NOT saved/.test(after.text), after);
    check("Q3 refused save leaves the original intact", (await stored(page, metaKey)) === "{bad-3", await stored(page, metaKey));
    await context.close();
  }

  // Q4 write silently dropped: read-back verification must catch it.
  {
    const { context, page } = await open({ seed: { [metaKey]: "{bad-4" }, fault: "drop-prefix" });
    const n = await notice(page);
    check("Q4 dropped write is detected by read-back verification", n.hidden === false && /read-back failed/.test(n.text), n);
    check("Q4 original survives a dropped preservation write", (await stored(page, metaKey)) === "{bad-4", await stored(page, metaKey));
    await context.close();
  }

  // Q5 reload after failed preservation with storage restored: preservation now succeeds.
  {
    // Phase 1: preservation fails (quota). Phase 2: a fresh context carries the same
    // storage forward with no fault, modelling a reload after storage is freed.
    const first = await open({ seed: { [metaKey]: "{bad-5" }, fault: "quota-prefix" });
    const carried = await first.context.storageState();
    await first.context.close();
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", storageState: carried });
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
    const n = await notice(page);
    check("Q5 reload after recovery preserves the original", (await stored(page, prefix + "1")) === "{bad-5", await allPrefixKeys(page));
    check("Q5 reload after recovery reports the preserved key", n.hidden === false && n.text.includes(prefix + "1"), n);
    await context.close();
  }

  // Q6 valid JSON, invalid star count is treated as unreadable and preserved.
  {
    const bad = JSON.stringify({ stars: { foyer: 9 }, bestTimes: {}, highScore: 0 });
    const { context, page } = await open({ seed: { [metaKey]: bad } });
    check("Q6 invalid star count is preserved, not loaded", (await stored(page, prefix + "1")) === bad && (await notice(page)).hidden === false, await allPrefixKeys(page));
    await context.close();
  }

  // Q7 negative high score is treated as unreadable and preserved.
  {
    const bad = JSON.stringify({ stars: {}, bestTimes: {}, highScore: -5 });
    const { context, page } = await open({ seed: { [metaKey]: bad } });
    check("Q7 negative high score is preserved, not loaded", (await stored(page, prefix + "1")) === bad, await allPrefixKeys(page));
    await context.close();
  }

  // Q8 valid record: no notice, no quarantine.
  {
    const good = JSON.stringify({ stars: { foyer: 2 }, bestTimes: { foyer: 40 }, highScore: 300 });
    const { context, page } = await open({ seed: { [metaKey]: good } });
    check("Q8 valid record shows no notice", (await notice(page)).hidden === true, await notice(page));
    check("Q8 valid record creates no quarantine key", (await allPrefixKeys(page)).length === 0, await allPrefixKeys(page));
    await context.close();
  }

  // Q9 an unrelated successful save does not clear the preservation notice.
  {
    const { context, page } = await open({ seed: { [metaKey]: "{bad-9" } });
    await award(page);
    const n = await notice(page);
    check("Q9 successful save does not clear the load notice", n.hidden === false && n.text.includes(prefix + "1"), n);
    await context.close();
  }

  // Q10 storage read denied on load: notice, saves refused would be unsafe; original cannot be read so saves are not claimed.
  {
    const { context, page } = await open({ fault: "read-denied" });
    const n = await notice(page);
    check("Q10 read-denied storage shows a persistent notice", n.hidden === false && /could not be read/.test(n.text), n);
    await context.close();
  }

  check("no page errors across quarantine scenarios", errors.length === 0, errors);
  await browser.close();
  server.close();
  const failed = checks.filter((c) => !c).length;
  console.log(`${checks.length - failed}/${checks.length} arcade quarantine checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
