// Portrait investigation camera, qualified in Chromium: a 390 x 844 phone viewport (touch emulation) and a
// landscape control. Browser emulation only: not native fullscreen or physical-device qualification.
// Usage: HHD_URL=http://127.0.0.1:PORT/index.html HHD_OUT=<dir> node e2e/portrait-camera.e2e.cjs
const { chromium } = require("playwright");
const os = require("os");

const URL = process.env.HHD_URL || "http://127.0.0.1:8765/index.html";
const OUT = process.env.HHD_OUT || os.tmpdir();
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};
const centreOf = (page, id) => page.locator(`g.hidden-obj[data-hotspot="${id}"] circle`).evaluate((c) => {
  const r = c.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
const hitAt = (page, x, y) => page.evaluate(([px, py]) => {
  const el = document.elementFromPoint(px, py);
  const g = el && el.closest("g.hidden-obj");
  return g ? g.dataset.hotspot : null;
}, [x, y]);
const setPan = (page, value) => page.evaluate((v) => {
  const el = document.querySelector("#scene-camera-pan");
  el.value = String(v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}, value);
const nextFrame = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));

async function open(browser, viewport, touch) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector(".scene-viewport")?.dataset.envRenderer === "webgl-foyer", null, { timeout: 30000 });
  await page.waitForTimeout(800);
  return { ctx, page, errors };
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {});
  console.log("browser:", browser.version(), "| sandbox: enabled (no --no-sandbox)");

  // ---- Portrait phone ----
  {
    const { ctx, page, errors } = await open(browser, { width: 390, height: 844 }, true);
    const vp = await page.locator(".scene-viewport").boundingBox();
    check("portrait: stage is the 3:4 portrait stage", (await page.locator(".scene-viewport").getAttribute("data-stage-aspect")) === "0.75");
    check("portrait: CSS stage ratio is 3:4", vp && Math.abs(vp.width / vp.height - 0.75) < 0.01, vp && `${vp.width.toFixed(0)}x${vp.height.toFixed(0)}`);
    check("portrait: whole stage sits above the bottom of the 844px screen on first load", vp && vp.y + vp.height <= 844, vp && `top=${vp.y.toFixed(0)} bottom=${(vp.y + vp.height).toFixed(0)}`);
    check("portrait: no horizontal page scroll", (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0);
    const slider = page.locator("#scene-camera-pan");
    check("portrait: pan slider is present", (await slider.count()) === 1);
    check("portrait: slider range is the camera pan limit (±2.75)", (await slider.getAttribute("min")) === "-2.75" && (await slider.getAttribute("max")) === "2.75");
    check("portrait: opens at the opening pan (-2.4)", Number(await slider.inputValue()) === -2.4, await slider.inputValue());

    const at0 = await centreOf(page, "foyer-pocket-watch");
    await setPan(page, -2.75);
    await nextFrame(page);
    await page.waitForTimeout(150);
    const atLimit = await centreOf(page, "foyer-pocket-watch");
    check("portrait: pan moves the hotspot on screen", Math.abs(at0.x - atLimit.x) > 20, `${at0.x.toFixed(0)} -> ${atLimit.x.toFixed(0)}`);
    check("portrait: slider keeps focus after the change", await page.evaluate(() => document.activeElement?.id === "scene-camera-pan"));

    // Velvet glove needs the far pan: after panning to the limit it must be in view, and its hit must be itself.
    const glove = await centreOf(page, "foyer-velvet-glove");
    const inView = glove.x > 40 && glove.x < 350 && glove.y > 0 && glove.y < 844;
    check("portrait: velvet glove is on screen at the pan limit", inView, `${glove.x.toFixed(0)},${glove.y.toFixed(0)}`);
    if (inView) {
      const hit = await hitAt(page, glove.x, glove.y);
      check("portrait: the velvet glove is the element under its own centre", hit === "foyer-velvet-glove", `hit=${hit}`);
    }
    check("portrait: no page errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  // ---- Landscape control ----
  {
    const { ctx, page, errors } = await open(browser, { width: 1280, height: 720 }, false);
    const vp = await page.locator(".scene-viewport").boundingBox();
    check("landscape: stage stays 2:1", (await page.locator(".scene-viewport").getAttribute("data-stage-aspect")) === "2");
    check("landscape: CSS stage ratio is 2:1", vp && Math.abs(vp.width / vp.height - 2) < 0.02, vp && `${vp.width.toFixed(0)}x${vp.height.toFixed(0)}`);
    check("landscape: no pan slider", (await page.locator("#scene-camera-pan").count()) === 0);
    check("landscape: no page errors", errors.length === 0, errors.join(" | "));
    await ctx.close();
  }

  await browser.close();
  const passed = results.filter((r) => r.ok).length;
  console.log(`portrait-camera checks: ${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error("portrait-camera suite error:", e); process.exit(2); });
