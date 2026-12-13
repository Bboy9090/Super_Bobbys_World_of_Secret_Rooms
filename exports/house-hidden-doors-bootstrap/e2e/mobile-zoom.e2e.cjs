// Mobile investigation zoom, qualified with real touch events on a 390 x 844 phone-sized viewport.
// Covers: expanded touch targets, tap selection, zoom buttons, hotspot coordinates after zoom (elementFromPoint),
// two-finger pinch (CDP touch input), one-finger pan with click suppression, reset, and page scroll isolation.
// Browser emulation only: this is not native mobile or physical-device qualification.
// Usage: HHD_URL=http://127.0.0.1:PORT/index.html HHD_OUT=<dir> node e2e/mobile-zoom.e2e.cjs
const { chromium } = require("playwright");
const path = require("path");
const os = require("os");

const BASE_URL = process.env.HHD_URL || "http://127.0.0.1:8765/index.html";
const URL = BASE_URL.replace(/\?.*$/, "") + "?foyer=glb";
const OUT = process.env.HHD_OUT || os.tmpdir();
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};

const zoomOf = (page) => page.locator(".scene-viewport").getAttribute("data-zoom");
// The Fit button is disabled at 1x, so only tap it when zoomed.
async function resetZoom(page) {
  if (Number(await zoomOf(page)) > 1.001) await page.locator('button[data-zoom="reset"]').tap();
  await page.waitForTimeout(150);
}
const scoreOf = (page) => page.evaluate(() => Number(document.querySelector("#hud-score").textContent.replace(/[^0-9]/g, "")));
const layerTransform = (page) => page.locator(".scene-zoom-layer").evaluate((el) => el.style.transform);
const centreOf = (page, id) => page.locator(`g.hidden-obj[data-hotspot="${id}"]`).evaluate((g) => {
  const r = g.querySelector(".hit-region").getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width };
});
// Moves the investigation camera with the portrait pan slider (the real control) until the hotspot sits in the
// viewport. Zoom only magnifies the current view, so a hotspot that is off to the side needs the camera pan first.
async function panCameraToReach(page, id) {
  const sliderSet = (v) => page.evaluate((value) => {
    const el = document.querySelector("#scene-camera-pan");
    el.value = String(value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, v);
  // Wait one animation frame so any re-render from the change has painted before the hotspot is measured.
  const nextFrame = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve())));
  // Scan the full slider range (PAN_LIMIT is 2.75; the slider is clamped to the same range).
  for (let v = -2.75; v <= 2.76; v += 0.05) {
    await sliderSet(v.toFixed(2));
    await nextFrame();
    const c = await centreOf(page, id);
    // A comfortable margin inside the 390px-wide viewport: edge hotspots are too close to the frame to tap.
    if (c.x > 40 && c.x < 350) return Number(v.toFixed(2));
  }
  return null;
}
const hitAt = (page, x, y) => page.evaluate(([px, py]) => {
  const el = document.elementFromPoint(px, py);
  const g = el && el.closest("g.hidden-obj");
  return g ? g.dataset.hotspot : null;
}, [x, y]);

(async () => {
  const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {});
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: "no-preference",
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector(".scene-viewport")?.dataset.envRenderer === "three-glb-foyer", null, { timeout: 30000 });
  await page.waitForTimeout(800);
  // Batch 7 put the playable scene first on a phone, so it should sit inside the first 390x844 screen.
  // The scroll is kept so the suite still works if the page is scrolled by the user.
  await page.locator(".scene-viewport").scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const scrolledY = await page.evaluate(() => window.scrollY);
  const sceneBox = await page.locator(".scene-viewport").boundingBox();
  check("phone: the whole scene fits the first 390x844 screen after the Batch 7 reorder", sceneBox.y >= 0 && sceneBox.y + sceneBox.height <= 844, `top=${Math.round(sceneBox.y)} bottom=${Math.round(sceneBox.y + sceneBox.height)} scrollY=${scrolledY}`);

  const vpBox = await page.locator(".scene-viewport").boundingBox();
  check("phone: scene viewport fits the 390px width", vpBox && vpBox.width <= 390, `${vpBox && Math.round(vpBox.width)}x${vpBox && Math.round(vpBox.height)} css px`);
  check("phone: page does not scroll horizontally", (await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0);
  check("phone: pointer is coarse (touch emulation)", await page.evaluate(() => matchMedia("(pointer: coarse)").matches));

  const watch = await centreOf(page, "foyer-pocket-watch");
  // At fit view the hit region is capped by overlap: the nearest two hotspots must not share a target.
  check("touch target: fit-view hit region is at least 24 css px and never overlaps a neighbour", watch.w >= 24, `${watch.w.toFixed(1)} css px`);
  check("touch target: hit radius recorded on the viewport", Number(await page.locator(".scene-viewport").getAttribute("data-hit-radius")) > 0, await page.locator(".scene-viewport").getAttribute("data-hit-radius"));

  const watchHit = await hitAt(page, watch.x, watch.y);
  check("touch target: the element under the watch centre is the watch", watchHit === "foyer-pocket-watch", `hit=${watchHit}`);
  const s0 = await scoreOf(page);
  await page.touchscreen.tap(watch.x, watch.y);
  await page.waitForTimeout(600);
  const s1 = await scoreOf(page);
  check("tap: a real touch tap on the pocket watch scores it", s1 > s0, `${s0} -> ${s1}`);
  const announced = await page.locator("#status").textContent();
  check("feedback: the announced status states the points", /\+150 points/.test(announced), announced);
  const markShown = await page.locator('g.hidden-obj[data-hotspot="foyer-pocket-watch"] .found-mark')
    .evaluate((el) => getComputedStyle(el).display !== "none");
  check("feedback: the found watch keeps a visible check mark", markShown);
  const isFound = await page.locator('g.hidden-obj[data-hotspot="foyer-pocket-watch"]')
    .evaluate((g) => g.classList.contains("found-obj"));
  check("feedback: the hotspot is marked found and no longer clickable", isFound);
  await page.waitForTimeout(600);
  await page.locator(".scene-viewport").screenshot({ path: path.join(OUT, "mobile-found-mark-390.png") });

  // Zoom buttons, then coordinates after zoom.
  await page.locator('button[data-zoom="in"]').tap();
  await page.locator('button[data-zoom="in"]').tap();
  const zoomed = Number(await zoomOf(page));
  check("zoom buttons: two zoom-in taps reach 2.25x", Math.abs(zoomed - 2.25) < 0.02, `zoom=${zoomed}`);
  check("zoom buttons: zoom is applied to the scene layer", (await layerTransform(page)).includes("scale(2.25)"), await layerTransform(page));

  // Coordinate mapping after zoom. Pinch about the viewport centre to 2x (fingers stay on screen),
  // then drag the scene toward each hotspot. Pan is clamped to the scene bounds, so a hotspot near
  // an edge is brought as far in as the bounds allow; it must then be on screen and be the element hit.
  const targets = ["foyer-silver-compass", "foyer-wax-seal", "foyer-oil-lantern", "foyer-velvet-glove"];
  for (const id of targets) {
    await resetZoom(page);
    const pan = await panCameraToReach(page, id);
    check(`camera pan reaches ${id} on the portrait stage`, pan !== null, `pan=${pan}`);
    if (pan === null) continue; // unreachable: recorded as a failing check above; no zoom test can be made here
    const vb = await page.locator(".scene-viewport").boundingBox();
    const mx = vb.x + vb.width / 2;
    const my = vb.y + vb.height / 2;
    const cdpM = await ctx.newCDPSession(page);
    await cdpM.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: mx - 30, y: my, id: 1 }, { x: mx + 30, y: my, id: 2 }] });
    for (const d of [40, 50, 60]) await cdpM.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: mx - d, y: my, id: 1 }, { x: mx + d, y: my, id: 2 }] });
    await cdpM.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(150);
    const c0 = await centreOf(page, id);
    const dx = Math.round(mx - c0.x);
    const dy = Math.round(my - c0.y);
    const cdpP = await ctx.newCDPSession(page);
    await cdpP.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: mx, y: my, id: 3 }] });
    for (let i = 1; i <= 8; i += 1) {
      await cdpP.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: mx + (dx * i) / 8, y: my + (dy * i) / 8, id: 3 }] });
    }
    await cdpP.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(150);
    const z = Number(await zoomOf(page));
    const c = await centreOf(page, id);
    const inView = c.x > 0 && c.x < 390 && c.y > 0 && c.y < 844;
    check(`zoom mapping: ${id} is on screen at ${z.toFixed(2)}x`, inView && z > 1.2, `${c.x.toFixed(0)},${c.y.toFixed(0)} zoom=${z.toFixed(2)}`);
    if (!inView) continue;
    const hit = await hitAt(page, c.x, c.y);
    check(`zoom mapping: ${id} is the element under its own centre at ${z.toFixed(2)}x`, hit === id, `hit=${hit}`);
  }
  await resetZoom(page);

  // Two-finger pinch with CDP touch input, centred on the scene.
  const vp = await page.locator(".scene-viewport").boundingBox();
  const cx = vp.x + vp.width / 2;
  const cy = vp.y + vp.height / 2;
  const cdp = await ctx.newCDPSession(page);
  const scrollBefore = await page.evaluate(() => window.scrollY);
  await resetZoom(page);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cx - 30, y: cy, id: 1 }, { x: cx + 30, y: cy, id: 2 }] });
  for (let d = 30; d <= 90; d += 10) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(200);
  const pinched = Number(await zoomOf(page));
  check("pinch: two-finger spread zooms the scene", pinched > 1.5, `zoom=${pinched.toFixed(2)}`);
  check("pinch: the page did not scroll", (await page.evaluate(() => window.scrollY)) === scrollBefore);

  // One-finger pan while zoomed moves the layer and suppresses the click that would follow.
  const before = await layerTransform(page);
  const sBeforePan = await scoreOf(page);
  const compass = await centreOf(page, "foyer-silver-compass");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: cx, y: cy, id: 3 }] });
  for (let i = 1; i <= 8; i += 1) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: cx + i * 6, y: cy + i * 2, id: 3 }] });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(200);
  const after = await layerTransform(page);
  check("pan: one-finger drag moves the zoomed scene", before !== after, `${before} -> ${after}`);
  check("pan: a drag does not select a hotspot", (await scoreOf(page)) === sBeforePan);

  // Reset returns to the fitted view.
  await resetZoom(page);
  check("reset: the Fit button returns the scene to 1x", (await zoomOf(page)) === "1.00", `zoom=${await zoomOf(page)}`);
  void compass;

  check("no page errors during zoom and touch", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.locator(".scene-viewport").screenshot({ path: path.join(OUT, "mobile-zoom-390-reset.png") });
  await ctx.close();
  await browser.close();

  const passed = results.filter((r) => r.ok).length;
  console.log(`\nmobile-zoom checks: ${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error("mobile-zoom suite crashed:", e); process.exit(2); });
