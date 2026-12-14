// Browser regression for arcade metadata persistence and locked-object scoring.
// Runs real Chromium with its sandbox enabled. Faults are injected only through
// Storage.prototype overrides, and each injected fault is named in its check.
const fs = require("fs");
const path = require("path");
const http = require("http");
const { chromium } = require("playwright");

const bin = process.env.CHROME_BIN;
if (!bin || !fs.existsSync(bin)) throw Error("Set CHROME_BIN to an installed Chrome/Chromium binary");
const root = process.env.GAME_ROOT ? path.resolve(process.env.GAME_ROOT) : path.resolve(__dirname, "..");
const metaKey = "bobbys-house-hidden-doors:seekmeta:v1";
const unreadableKey = metaKey + ":unreadable:1"; // collision-safe quarantine key (Wave 22)
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".glb": "model/gltf-binary", ".json": "application/json" };
(async () => {

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = path.join(root, urlPath === "/" ? "index.html" : urlPath);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/index.html?motion=reduce`;

const checks = [];
const check = (name, ok, detail) => { checks.push(ok); console.log((ok ? "PASS " : "FAIL ") + name + " " + JSON.stringify(detail ?? "")); };

const browser = await chromium.launch({ executablePath: bin, headless: true, chromiumSandbox: true });
async function freshPage(init) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
  return { context, page, errors };
}
const notice = (page) => page.evaluate(() => { const el = document.querySelector("#meta-notice"); return el ? { hidden: el.hidden, text: el.textContent } : { hidden: null, text: null, missing: true }; });
const score = (page) => page.evaluate(() => Number(document.querySelector("#hud-score").textContent.replace(/[^0-9]/g, "")));
const status = (page) => page.evaluate(() => document.querySelector("#status").textContent);

// 1. Fresh profile: no stored record, no notice.
{
  const { context, page, errors } = await freshPage();
  const n = await notice(page);
  check("fresh profile shows no metadata notice", n.hidden === true, n);
  check("fresh profile has no page errors", errors.length === 0, errors);
  await context.close();
}

// 2. Corrupted record: notice, raw record kept under the side key, game usable.
{
  const { context, page, errors } = await freshPage();
  await page.evaluate((k) => localStorage.setItem(k, "{not json"), metaKey);
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
  const n = await notice(page);
  check("corrupted record shows a visible notice", n.hidden === false && /unreadable/.test(n.text), n);
  const kept = await page.evaluate((k) => localStorage.getItem(k), unreadableKey);
  check("corrupted raw record preserved under the first quarantine key", kept === "{not json", kept);
  check("corrupted profile has no page errors", errors.length === 0, errors);
  await context.close();
}

// 3. Storage unreadable: getItem throws. Notice must say progress is not kept.
{
  const init = `(() => { const real = Storage.prototype.getItem; Storage.prototype.getItem = function (k) { if (k === ${JSON.stringify(metaKey)}) throw new DOMException("denied", "SecurityError"); return real.call(this, k); }; })();`;
  const { context, page, errors } = await freshPage(init);
  const n = await notice(page);
  check("unreadable storage shows a visible notice", n.hidden === false && /could not be read/.test(n.text), n);
  check("unreadable storage has no page errors", errors.length === 0, errors);
  await context.close();
}

// 4. Quota failure on save. Any unlocked find scores above the stored best (0), so it saves.
{
  const init = `(() => { const real = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === ${JSON.stringify(metaKey)}) throw new DOMException("full", "QuotaExceededError"); return real.call(this, k, v); }; })();`;
  const { context, page, errors } = await freshPage(init);
  const target = page.locator(".hidden-obj:not(.locked-obj):not(.found-obj)").first();
  await target.click({ force: true });
  await page.waitForTimeout(150);
  const n = await notice(page);
  check("quota failure shows NOT saved notice", n.hidden === false && /NOT saved/.test(n.text) && /storage is full/.test(n.text), n);
  const s = await score(page);
  check("in-session score still advances after failed save (not hidden)", s > 0, s);
  const stored = await page.evaluate((k) => localStorage.getItem(k), metaKey);
  check("failed save wrote nothing to the stored record", stored === null, stored);
  check("quota profile has no page errors", errors.length === 0, errors);
  await context.close();
}

// 5. Successful save clears the notice and stores the score.
{
  const { context, page, errors } = await freshPage();
  await page.locator(".hidden-obj:not(.locked-obj):not(.found-obj)").first().click({ force: true });
  await page.waitForTimeout(150);
  const n = await notice(page);
  check("successful save shows no notice", n.hidden === true, n);
  const stored = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), metaKey)) || "null");
  const s = await score(page);
  check("stored highScore equals in-session score", stored && stored.highScore === s, { stored: stored && stored.highScore, hud: s });
  check("success profile has no page errors", errors.length === 0, errors);
  await context.close();
}

// 6. Natural negative: a locked object awards nothing and claims no discovery.
// The foyer has no locked objects, so the test seeds a valid save that starts in the
// basement, where a secret-gated object is locked, using the game's own save serializer.
{
  const { pathToFileURL } = require("url");
  const gameState = await import(pathToFileURL(path.join(root, "src/gameReducer.mjs")).href);
  const doorGraph = await import(pathToFileURL(path.join(root, "src/doorGraph.mjs")).href);
  const saveState = await import(pathToFileURL(path.join(root, "src/saveState.mjs")).href);
  const seeded = { ...gameState.createNewGame(doorGraph.createHouseGraph(), {}), currentRoom: "basement-landing" };
  const saveKey = "bobbys-house-hidden-doors:save:v1";
  const { context, page, errors } = await freshPage();
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [saveKey, saveState.serializeSave(seeded)]);
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
  await page.click("#load");
  await page.waitForFunction(() => document.querySelector("#status").textContent.includes("restored"));
  const locked = page.locator(".hidden-obj.locked-obj").first();
  const lockedCount = await page.locator(".hidden-obj.locked-obj").count();
  check("fixture: restored basement contains a locked object", lockedCount > 0, lockedCount);
  const before = await score(page);
  await locked.click({ force: true });
  await page.waitForTimeout(150);
  const s = await status(page);
  check("locked object awards zero points", (await score(page)) === before, { before, after: await score(page) });
  check("locked object shows no discovery message", !/Found key clue|Spotted hidden object/.test(s), s);
  check("locked profile has no page errors", errors.length === 0, errors);
  await context.close();
}

await browser.close();
server.close();
const failed = checks.filter((c) => !c).length;
console.log(`${checks.length - failed}/${checks.length} arcade persistence checks passed`);
process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
