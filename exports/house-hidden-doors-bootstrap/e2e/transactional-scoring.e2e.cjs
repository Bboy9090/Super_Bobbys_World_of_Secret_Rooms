// Transactional scoring regression, real Chromium with its sandbox enabled.
// Test-only fault injection: this harness rewrites /src/gameReducer.mjs in memory when
// a fault is armed via /__test/fault. Production files are never modified.
const fs = require("fs");
const path = require("path");
const http = require("http");
const { pathToFileURL } = require("url");
const { chromium } = require("playwright");

const bin = process.env.CHROME_BIN;
if (!bin || !fs.existsSync(bin)) throw Error("Set CHROME_BIN to an installed Chrome/Chromium binary");
const root = path.resolve(process.env.GAME_ROOT || path.join(__dirname, ".."));
const saveKey = "bobbys-house-hidden-doors:save:v1";
const types = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".glb": "model/gltf-binary", ".json": "application/json" };

let fault = null; // "secret:<id>" | "door:<id>" | "item:<id>"
function injectFault(source, armed) {
  const [kind, id] = armed.split(":");
  const field = kind === "secret" ? "secretId" : kind === "item" ? "itemId" : "doorId";
  const marker = "export function reduceGameAction(state, graph, action) {";
  if (!source.includes(marker)) throw new Error("injection marker missing in gameReducer.mjs");
  return source.replace(marker, "function reduceGameActionReal(state, graph, action) {") + `
// TEST-ONLY fault: ${armed}
export function reduceGameAction(state, graph, action) {
  if (action && action.${field} === ${JSON.stringify(id)}) throw new Error("injected test fault: ${armed}");
  return reduceGameActionReal(state, graph, action);
}
`;
}
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/__test/fault") {
    fault = url.searchParams.get("set") || null;
    res.writeHead(200, { "content-type": "text/plain" }); res.end(String(fault)); return;
  }
  const urlPath = decodeURIComponent(url.pathname);
  const file = path.join(root, urlPath === "/" ? "index.html" : urlPath);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.setHeader("cache-control", "no-store");
  if (urlPath === "/src/gameReducer.mjs" && fault) {
    res.writeHead(200, { "content-type": types[".mjs"] });
    res.end(injectFault(fs.readFileSync(file, "utf8"), fault));
    return;
  }
  res.writeHead(200, { "content-type": types[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const content = await import(pathToFileURL(path.join(root, "src/roomContent.mjs")).href);
  const gameState = await import(pathToFileURL(path.join(root, "src/gameReducer.mjs")).href);
  const doorGraph = await import(pathToFileURL(path.join(root, "src/doorGraph.mjs")).href);
  const saveState = await import(pathToFileURL(path.join(root, "src/saveState.mjs")).href);
  const labelOf = (room, id) => content.roomContent(room).hotspots.find((h) => h.id === id).label;
  const seededSave = (room) => saveState.serializeSave({ ...gameState.createNewGame(doorGraph.createHouseGraph(), {}), currentRoom: room });

  const browser = await chromium.launch({ executablePath: bin, headless: true, chromiumSandbox: true });
  const checks = [];
  const check = (name, ok, detail) => { checks.push(ok); console.log((ok ? "PASS " : "FAIL ") + name + " " + JSON.stringify(detail ?? "")); };
  const errors = [];

  async function openGame({ armed = null, room = null } = {}) {
    await fetch(`${base}/__test/fault?set=${encodeURIComponent(armed || "")}`);
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(`${base}/index.html?motion=reduce`, { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
    if (room) {
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [saveKey, seededSave(room)]);
      await page.reload({ waitUntil: "load" });
      await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
      await page.click("#load");
      await page.waitForFunction(() => document.querySelector("#status").textContent.includes("restored"));
    }
    return { context, page };
  }
  const hudScore = (page) => page.evaluate(() => Number(document.querySelector("#hud-score").textContent.replace(/[^0-9]/g, "")));
  const hudCombo = (page) => page.evaluate(() => document.querySelector("#hud-combo").textContent.trim());
  const foundCount = (page) => page.evaluate(() => document.querySelectorAll(".found-obj").length);
  const invCount = (page) => page.evaluate(() => document.querySelectorAll(".inv-tag").length);
  const statusText = (page) => page.evaluate(() => document.querySelector("#status").textContent);
  const objectFor = (page, label) => page.locator("g.hidden-obj").filter({ has: page.locator("title", { hasText: label }) }).first();

  // S1 single-action rejection, foyer wall seam, injected reducer fault.
  {
    const { context, page } = await openGame({ armed: "secret:foyer-wall-seam" });
    await objectFor(page, labelOf("foyer", "foyer-wall-seam")).click({ force: true });
    await page.waitForTimeout(150);
    check("S1 rejected discovery awards zero points", (await hudScore(page)) === 0, { score: await hudScore(page) });
    check("S1 rejected discovery leaves combo at x1", (await hudCombo(page)) === "x1", { combo: await hudCombo(page) });
    check("S1 rejected discovery marks nothing found", (await foundCount(page)) === 0, { found: await foundCount(page) });
    const s = await statusText(page);
    check("S1 rejected discovery shows the reducer reason, not success", /injected test fault/.test(s) && !/Found key clue/.test(s), s);
    await context.close();
  }

  // S2 multi-step rejection: discovery succeeds in isolation but the door reveal is faulted.
  {
    const { context, page } = await openGame({ armed: "door:library-basement", room: "library" });
    await objectFor(page, labelOf("library", "library-bookcase-latch")).click({ force: true });
    await page.waitForTimeout(150);
    check("S2 partial failure leaves no discovery recorded", (await foundCount(page)) === 0, { found: await foundCount(page) });
    check("S2 partial failure awards zero points", (await hudScore(page)) === 0, { score: await hudScore(page) });
    check("S2 partial failure shows the reducer reason", /injected test fault/.test(await statusText(page)), await statusText(page));
    await context.close();
  }

  // S3 rejected item pickup must not touch inventory or score.
  {
    const { context, page } = await openGame({ armed: "item:brass-eye-key", room: "library" });
    await objectFor(page, labelOf("library", "brass-eye-key")).click({ force: true });
    await page.waitForTimeout(150);
    check("S3 rejected pickup leaves inventory empty", (await invCount(page)) === 0, { items: await invCount(page) });
    check("S3 rejected pickup awards zero points", (await hudScore(page)) === 0, { score: await hudScore(page) });
    await context.close();
  }

  // S4 valid discovery scores, and a duplicate click does not score again.
  {
    const { context, page } = await openGame();
    await objectFor(page, labelOf("foyer", "foyer-wall-seam")).click({ force: true });
    await page.waitForTimeout(150);
    const once = await hudScore(page);
    check("S4 valid discovery awards points", once > 0, { score: once });
    check("S4 valid discovery marks the clue found", (await foundCount(page)) === 1, { found: await foundCount(page) });
    check("S4 valid discovery shows success", /Found key clue/.test(await statusText(page)), await statusText(page));
    await objectFor(page, labelOf("foyer", "foyer-wall-seam")).click({ force: true });
    await page.waitForTimeout(150);
    check("S4 duplicate discovery awards nothing more", (await hudScore(page)) === once, { once, after: await hudScore(page) });
    await context.close();
  }

  // S5 valid multi-step discovery scores exactly once and records the discovery.
  {
    const { context, page } = await openGame({ room: "library" });
    await objectFor(page, labelOf("library", "library-bookcase-latch")).click({ force: true });
    await page.waitForTimeout(150);
    check("S5 valid multi-step discovery is recorded", (await foundCount(page)) === 1, { found: await foundCount(page) });
    check("S5 valid multi-step discovery awards points", (await hudScore(page)) > 0, { score: await hudScore(page) });
    await context.close();
  }

  await fetch(`${base}/__test/fault?set=`);
  await browser.close();
  server.close();
  check("no page errors across all scenarios", errors.length === 0, errors);
  const failed = checks.filter((c) => !c).length;
  console.log(`${checks.length - failed}/${checks.length} transactional scoring checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
