// Headless runtime check of the House of Hidden Doors vertical slice.
// Usage: (cd exports/house-hidden-doors-bootstrap && python3 -m http.server 8765 --bind 127.0.0.1) &
//        HHD_OUT=/some/dir node e2e/vertical-slice.e2e.cjs   (needs playwright + python3 Pillow)
// clean start -> one room (library) -> puzzle solve (latch + key -> unlock) -> save -> reload -> load
const { chromium } = require("playwright");
const { execFileSync } = require("child_process");
const path = require("path");

const URL = process.env.HHD_URL || "http://127.0.0.1:8765/index.html";
const OUT = process.env.HHD_OUT || require("os").tmpdir();
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };

function pixelStats(file) {
  const py = `import sys;from PIL import Image,ImageStat
im=Image.open(sys.argv[1]).convert('RGB');s=ImageStat.Stat(im)
print(len(set(im.resize((200,150)).getdata())), round(sum(s.stddev)/3,2), im.size[0], im.size[1])`;
  const [colors, std, w, h] = execFileSync("python3", ["-I", "-c", py, file]).toString().trim().split(" ").map(Number);
  return { colors, std, w, h };
}

async function shot(page, name) {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  const s = pixelStats(file);
  check(`screenshot ${name} non-blank`, s.colors > 50 && s.std > 10, `${s.w}x${s.h}, ${s.colors} colors, stddev ${s.std}`);
  return file;
}

const status = (page) => page.locator("#status").textContent();
const room = (page) => page.locator("#game").getAttribute("data-room");

(async () => {
  const browser = await chromium.launch({ ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}), chromiumSandbox: true });
  console.log("browser:", "chromium", browser.version());
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });

  // 1. Clean start
  await page.goto(URL);
  check("clean start: no save in storage", await page.evaluate(() => localStorage.getItem("bobbys-house-hidden-doors:save:v1") === null),
    `keys=${await page.evaluate(() => Object.keys(localStorage).join(","))}`);
  check("clean start in foyer", (await room(page)) === "foyer");
  await shot(page, "01-foyer-clean-start");

  // Negative: Load with no save
  await page.click("#load");
  check("NEG load with no save is refused", /No saved investigation/.test(await status(page)), await status(page));

  // Negative: misclick on empty clutter costs time
  const t0 = await page.locator("#hud-timer").textContent();
  const svgLoc = page.locator(".scene-viewport svg");
  const vp = await svgLoc.boundingBox();
  await svgLoc.click({ position: { x: vp.width * 0.3, y: vp.height * 0.9 } });
  const t1 = await page.locator("#hud-timer").textContent();
  check("NEG misclick penalised", /Nothing hidden/.test(await status(page)) && t1 < t0, `timer ${t0} -> ${t1}`);

  // Keyboard: Tab to the foyer story hotspot and press Enter
  const seam = page.locator('[data-hotspot="foyer-wall-seam"]');
  await seam.focus();
  check("keyboard: hotspot focusable", await seam.evaluate((el) => document.activeElement === el));
  await page.keyboard.press("Enter");
  check("keyboard: Enter activates hotspot", /Found key clue/.test(await status(page)), await status(page));

  // Into the library (door via keyboard too)
  const openBtn = page.locator('[data-door="foyer-library"] button');
  if (await openBtn.count()) { await openBtn.focus(); await page.keyboard.press("Enter"); }
  await page.locator('[data-door="foyer-library"] button').click();
  check("entered one room: library", (await room(page)) === "library", await room(page));
  await shot(page, "02-library-entered");

  // Negative: basement door still hidden before clue
  const bState0 = await page.locator('[data-door="library-basement"] .door-state').textContent();
  check("NEG basement door hidden before clue", bState0 === "hidden", bState0);

  // Puzzle solve: find latch (keyboard Space), then key (mouse), then unlock
  const latch = page.locator('[data-hotspot="library-bookcase-latch"]');
  await latch.focus();
  await page.keyboard.press(" ");
  const key = page.locator('[data-hotspot="brass-eye-key"]');
  await key.click();
  const bState1 = await page.locator('[data-door="library-basement"] .door-state').textContent();
  check("puzzle: latch reveals basement door", bState1 !== "hidden", bState1);
  await page.locator('[data-door="library-basement"] button').click();
  const bState2 = await page.locator('[data-door="library-basement"] .door-state').textContent();
  check("puzzle solved: basement door unlocked with brass-eye-key", bState2 === "open", bState2);
  await shot(page, "03-library-puzzle-solved");

  // Save
  await page.click("#save");
  check("save acknowledged", /saved/i.test(await status(page)), await status(page));
  const saved = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage)));

  // Reload -> fresh state -> Load
  await page.reload();
  check("after reload: fresh foyer before load", (await room(page)) === "foyer", await room(page));
  await page.click("#load");
  check("load restores library", (await room(page)) === "library", await status(page));
  const inv = await page.locator(".inv-tag").allTextContents();
  check("load restores inventory", inv.includes("brass eye key"), inv.join(","));
  const bState3 = await page.locator('[data-door="library-basement"] .door-state').textContent();
  check("load restores open door", bState3 === "open", bState3);
  const journal = await page.locator('[data-testid="clue-journal"] li').allTextContents();
  check("load restores journal", journal.includes("library bookcase latch") && journal.includes("foyer wall seam"), journal.join(","));
  await shot(page, "04-reloaded-from-save");

  // Negative: corrupted save is rejected without crashing
  const saveKey = Object.keys(saved).find((k) => saved[k].includes("library"));
  await page.evaluate((k) => localStorage.setItem(k, "{not json"), saveKey);
  await page.click("#load");
  check("NEG corrupted save rejected", (await room(page)) === "library" && !/restored/.test(await status(page)), await status(page));
  await page.evaluate(([k, v]) => localStorage.setItem(k, v), [saveKey, saved[saveKey]]);

  check("no page errors (motion-default context)", errors.length === 0, errors.join(" | "));

  // Reduced motion
  const rmCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const rm = await rmCtx.newPage();
  await rm.goto(URL);
  const rmMatch = await rm.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const btnTrans = await rm.evaluate(() => getComputedStyle(document.querySelector("#save")).transitionDuration);
  const barTrans = await rm.evaluate(() => getComputedStyle(document.querySelector("#timer-bar")).transitionDuration);
  check("reduced motion: media query active", rmMatch);
  check("reduced motion: transitions collapsed", parseFloat(btnTrans) < 0.001 && parseFloat(barTrans) < 0.001, `button ${btnTrans}, timer-bar ${barTrans}`);
  await rm.locator('[data-hotspot="foyer-wall-seam"]').focus();
  await rm.keyboard.press("Enter");
  check("reduced motion: slice still playable", /Found key clue/.test(await rm.locator("#status").textContent()));
  await shot(rm, "05-reduced-motion-foyer");
  const normTrans = await page.evaluate(() => getComputedStyle(document.querySelector("#save")).transitionDuration);
  check("NEG default motion keeps transitions", parseFloat(normTrans) > 0.05, normTrans);

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  require("fs").writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
